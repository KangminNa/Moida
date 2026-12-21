import type { Line, SessionMeta, Tool } from './line';
import { type PlanQuestion, PlanQuestionReader, type QuestionTarget } from './plan-question';
import { type Span, SpanSplitter } from './spans';
import { type Target, TargetExtractor } from './targets';

// context 계획 C0 조사 (docs/세션.md 10장): ② 후보 찾기 → ③ 점수 · 상한을 메모리에서 돌려 기준값을 잰다.
// 서버의 SQL(대상 색인 · pg_bigm grep · 기간)을 흉내 낸다. AI는 없다.
//   점수 = 대상 일치 5 (질문 낱말이 대상 열쇠에 들면 3) + Σ log(1 + 낱말 나온 수) + 최근성 2·½^(일/14)
//        + 같은 cwd 2 + 사람 말 있는 구간 1. 기간이 있으면 그 밖의 구간은 뺀다.

export interface PlanSession {
  key: string;
  tool: Tool;
  sourceId: string | null;
  title: string;
  cwd: string | null;
  lines: string[];
  targets: Target[];
  spans: Map<number, { spans: Span[]; spanOf: Int32Array }>;
}

export interface Pick {
  session: PlanSession;
  span: Span;
  score: number;
  /** 고른 까닭: 맞은 대상 · 낱말 수 */
  why: { targets: string[]; terms: Record<string, number> };
}

export interface PlanAnswer {
  picks: Pick[];
  /** 상한에 잘린 후보 수 */
  more: number;
  ms: number;
  /** 정답이 붙은 질문만 */
  recall: number | null;
  precision: number | null;
  missed: string[];
}

export interface PlanLimits {
  top: number;
  perSession: number;
}

const DAY = 86_400_000;

export class PlanSurvey {
  readonly sessions: PlanSession[] = [];

  constructor(
    private readonly gaps: readonly number[],
    private readonly limits: PlanLimits = { top: 20, perSession: 3 },
  ) {}

  add(key: string, tool: Tool, meta: SessionMeta, lines: readonly Line[]): void {
    const targets = TargetExtractor.from(lines, meta);
    const firstAsk = lines.find((l) => l.role === 'user' && l.kind === null)?.text ?? '';
    const spans = new Map<number, { spans: Span[]; spanOf: Int32Array }>();
    for (const gap of this.gaps) {
      const list = new SpanSplitter(gap).split(lines, targets);
      const spanOf = new Int32Array(lines.length);
      list.forEach((s, i) => {
        spanOf.fill(i, s.from - 1, s.to);
      });
      spans.set(gap, { spans: list, spanOf });
    }
    this.sessions.push({
      key,
      tool,
      sourceId: meta.sourceId,
      title: (meta.title ?? firstAsk).replace(/\s+/g, ' ').slice(0, 80) || key,
      cwd: meta.cwd,
      lines: lines.map((l) => l.text.toLowerCase()),
      targets,
      spans,
    });
  }

  ask(question: PlanQuestion, gap: number, now: number): PlanAnswer {
    const started = performance.now();
    const all: Pick[] = [];
    for (const session of this.sessions) all.push(...this.score(session, question, gap, now));
    all.sort((a, b) => b.score - a.score);
    const per = new Map<PlanSession, number>();
    const picks: Pick[] = [];
    for (const p of all) {
      const n = per.get(p.session) ?? 0;
      if (n >= this.limits.perSession || picks.length >= this.limits.top) continue;
      per.set(p.session, n + 1);
      picks.push(p);
    }
    const ms = performance.now() - started;
    return { picks, more: all.length - picks.length, ms, ...PlanSurvey.grade(question, picks) };
  }

  /** 한 세션의 구간마다 점수. 증거가 없는 구간은 후보가 아니다 (기간 질문은 기간 안이면 후보) */
  private score(session: PlanSession, q: PlanQuestion, gap: number, now: number): Pick[] {
    const cut = session.spans.get(gap);
    if (!cut) return [];
    const termHits = cut.spans.map(() => ({}) as Record<string, number>);
    for (const term of q.terms) {
      const t = term.toLowerCase();
      session.lines.forEach((text, i) => {
        const n = PlanSurvey.count(text, t);
        if (!n) return;
        const hits = termHits[cut.spanOf[i] ?? 0];
        if (hits) hits[term] = (hits[term] ?? 0) + n;
      });
    }
    const sameCwd = !!q.cwd && session.cwd === q.cwd;
    const out: Pick[] = [];
    cut.spans.forEach((span, i) => {
      const end = span.endAt ? Date.parse(span.endAt) : Number.NaN;
      const start = span.startAt ? Date.parse(span.startAt) : end;
      if (q.window && (Number.isNaN(end) || end < q.window.since || start >= q.window.until))
        return;
      const matched = PlanSurvey.matchTargets(span, q);
      const terms = termHits[i] ?? {};
      const termScore = Object.values(terms).reduce((s, n) => s + Math.log(1 + n), 0);
      if (!matched.score && !termScore && !q.window) return;
      const age = Number.isNaN(end) ? 365 : Math.max(0, (now - end) / DAY);
      const score =
        matched.score +
        termScore +
        2 * 0.5 ** (age / 14) +
        (sameCwd ? 2 : 0) +
        (span.asks > 0 ? 1 : 0) +
        (q.window ? Math.log(1 + span.asks) : 0);
      out.push({ session, span, score, why: { targets: matched.keys, terms } });
    });
    return out;
  }

  /** 질문의 대상이 구간의 대상과 맞는가: 같은 열쇠 · 파일 끝 이름 · 호스트 5, 질문 낱말이 열쇠에 들면 3 */
  static matchTargets(span: Span, q: PlanQuestion): { score: number; keys: string[] } {
    const keys = new Set<string>();
    let score = 0;
    for (const want of q.targets) {
      const hit = span.targets.find((t) => PlanSurvey.same(t, want));
      if (hit) {
        score += 5;
        keys.add(`${hit.kind} ${hit.key}`);
      }
    }
    for (const term of q.terms) {
      const t = term.toLowerCase();
      if (t.length < 4) continue;
      const hit = span.targets.find((x) => x.kind !== 'command' && x.key.includes(t));
      if (hit && !keys.has(`${hit.kind} ${hit.key}`)) {
        score += 3;
        keys.add(`${hit.kind} ${hit.key}`);
      }
    }
    return { score, keys: [...keys] };
  }

  private static same(t: Target, want: QuestionTarget): boolean {
    if (want.kind && want.kind !== t.kind) return false;
    const w = want.key.toLowerCase();
    const k = t.key.toLowerCase();
    if (k === w) return true;
    if (t.kind === 'file') return k.endsWith(`/${w}`) || w.endsWith(`/${k}`);
    if (t.kind === 'site') return k.startsWith(`${w}/`) || k === w.split('/')[0];
    return false;
  }

  static count(text: string, term: string): number {
    if (!term) return 0;
    let n = 0;
    for (
      let at = text.indexOf(term);
      at >= 0 && n < 1000;
      at = text.indexOf(term, at + term.length)
    )
      n++;
    return n;
  }

  /** 정답 세션을 맞혔는가 (세션 단위) */
  static grade(q: PlanQuestion, picks: readonly Pick[]): Omit<PlanAnswer, 'picks' | 'more' | 'ms'> {
    if (!q.expect.length) return { recall: null, precision: null, missed: [] };
    const hit = (s: PlanSession) => q.expect.some((e) => PlanSurvey.is(s, e));
    const missed = q.expect.filter((e) => !picks.some((p) => PlanSurvey.is(p.session, e)));
    const good = picks.filter((p) => hit(p.session)).length;
    return {
      recall: (q.expect.length - missed.length) / q.expect.length,
      precision: picks.length ? good / picks.length : 0,
      missed,
    };
  }

  static is(s: PlanSession, expect: string): boolean {
    const e = expect.toLowerCase();
    return (
      !!s.sourceId?.toLowerCase().startsWith(e) ||
      s.key.toLowerCase().includes(e) ||
      s.title.toLowerCase().includes(e)
    );
  }

  /**
   * 저절로 만든 질문: 세션 n개를 고루 골라 그 세션의 대상(명령 빼고 위 2개) · 첫 사람 말의 낱말로 묻고,
   * 그 세션이 위 5개 세션 안에 드는지 본다. 대상 색인과 낱말 찾기를 따로 잰다
   */
  selfCheck(
    n: number,
    gap: number,
    now: number,
  ): { byTarget: number; byAsk: number; asked: number } {
    const pool = this.sessions.filter((s) => s.lines.length > 0);
    const step = Math.max(1, Math.floor(pool.length / Math.max(1, n)));
    let byTarget = 0;
    let byAsk = 0;
    let asked = 0;
    for (let i = 0; i < pool.length && asked < n; i += step) {
      const s = pool[i];
      if (!s) continue;
      asked++;
      const top = PlanSurvey.topTargets(s.targets, 2).map((t) => `${t.kind}:${t.key}`);
      if (top.length && this.rankOf(s, { q: s.title, targets: top }, gap, now, true) < 5)
        byTarget++;
      const words = PlanQuestionReader.words(s.title).slice(0, 6);
      if (words.length && this.rankOf(s, { q: words.join(' ') }, gap, now, false) < 5) byAsk++;
    }
    return { byTarget: asked ? byTarget / asked : 0, byAsk: asked ? byAsk / asked : 0, asked };
  }

  private rankOf(
    s: PlanSession,
    input: { q: string; targets?: string[] },
    gap: number,
    now: number,
    targetsOnly: boolean,
  ): number {
    const q = PlanQuestionReader.read(input, now);
    if (targetsOnly) q.terms = [];
    q.window = null;
    const order: PlanSession[] = [];
    for (const p of this.ask(q, gap, now).picks)
      if (!order.includes(p.session)) order.push(p.session);
    const at = order.indexOf(s);
    return at < 0 ? Number.POSITIVE_INFINITY : at;
  }

  static topTargets(targets: readonly Target[], n: number): Target[] {
    const sum = new Map<string, Target>();
    for (const t of targets) {
      if (t.kind === 'command') continue;
      const id = `${t.kind}:${t.key}`;
      const had = sum.get(id);
      if (had) had.weight += t.weight;
      else sum.set(id, { ...t });
    }
    return [...sum.values()].sort((a, b) => b.weight - a.weight).slice(0, n);
  }
}
