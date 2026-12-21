import type { Line, SessionMeta, Tool } from './line';
import { type PlanQuestion, PlanQuestionReader, type QuestionTarget } from './plan-question';
import { PlanScore, type ScoreTarget } from './plan-score';
import { PlanSpread } from './plan-spread';
import { SurveySpread } from './plan-survey-spread';
import { type Target, TargetExtractor } from './targets';
import { type Turn, TurnSplitter, TurnState, type TurnStateKind } from './turns';

// context 계획 C0 조사 (docs/세션.md 10장): ② 후보 찾기 → ③ 점수 · 상한을 메모리에서 돌려 기준값을 잰다.
// 서버의 SQL(대상 색인 · pg_bigm grep · 기간)을 흉내 낸다. AI는 없다.
//   점수는 서버의 session_plan과 같은 PlanScore (C2: 대상 × 종류 무게 × IDF + 낱말 + 최근 + 같은 cwd + 해결됨).
//   기간이 있으면 그 밖의 회차는 뺀다. 단위는 회차 (C1, 사람 말 하나 ~ 다음 사람 말 앞)

export interface PlanSession {
  key: string;
  tool: Tool;
  sourceId: string | null;
  /** 부모 세션(하위 에이전트 · 포크)의 source id */
  parentSourceId: string | null;
  title: string;
  cwd: string | null;
  lines: string[];
  targets: Target[];
  turns: Turn[];
  /** 줄마다 든 회차의 번호 (0부터) */
  turnOf: Int32Array;
  /** 회차마다 판정 (읽을 때 셈, C1) */
  states: TurnStateKind[];
  /** 회차마다 질문의 낱말 (서버의 turns.terms, C3a) */
  terms: string[][];
}

export interface Pick {
  session: PlanSession;
  sessionKey: string;
  turn: Turn;
  score: number;
  /** 고른 까닭: 맞은 대상 · 낱말 수 · 관계로 넓힌 것 (C3a) */
  why: { targets: string[]; terms: Record<string, number>; extra?: string[] };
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

export class PlanSurvey {
  readonly sessions: PlanSession[] = [];
  /** 대상(kind:key)마다 그 대상을 쓴 세션 수 (IDF의 df). 세션을 더하면 다시 센다 */
  private df: Map<string, number> | null = null;
  /** 관계로 넓히기의 색인 (세션을 더하면 다시 만든다) */
  private spreader: SurveySpread | null = null;

  constructor(
    private readonly limits: PlanLimits = { top: PlanScore.TOP, perSession: PlanScore.PER_SESSION },
  ) {}

  add(key: string, tool: Tool, meta: SessionMeta, lines: readonly Line[]): void {
    const targets = TargetExtractor.from(lines, meta);
    const firstAsk = lines.find((l) => l.role === 'user' && l.kind === null)?.text ?? '';
    const turns = TurnSplitter.continue(null, lines, targets, 1);
    const turnOf = new Int32Array(lines.length);
    turns.forEach((t, i) => {
      turnOf.fill(i, t.from - 1, t.to);
    });
    this.df = null;
    this.spreader = null;
    this.sessions.push({
      key,
      tool,
      sourceId: meta.sourceId,
      parentSourceId: meta.parent?.sourceId ?? null,
      title: (meta.title ?? firstAsk).replace(/\s+/g, ' ').slice(0, 80) || key,
      cwd: meta.cwd,
      lines: lines.map((l) => l.text.toLowerCase()),
      targets,
      turns,
      turnOf,
      states: turns.map((t, i) => TurnState.of(t, turns[i + 1] ?? null).state),
      terms: turns.map((t) => PlanSpread.termsOf(t.ask)),
    });
  }

  /** spread가 false면 관계로 넓히기(C3a) 전의 C2 고르기 (견주기용) */
  ask(question: PlanQuestion, now: number, spread = true): PlanAnswer {
    const started = performance.now();
    let all: Pick[] = [];
    for (const session of this.sessions) all.push(...this.score(session, question, now));
    if (spread) {
      this.spreader ??= new SurveySpread(this.sessions, this.dfMap());
      all = this.spreader.apply(all, question, now);
    }
    const { picks, more } = PlanScore.cap(all, this.limits.top, this.limits.perSession);
    const ms = performance.now() - started;
    return { picks, more, ms, ...PlanSurvey.grade(question, picks) };
  }

  /** 한 세션의 회차마다 점수. 증거가 없는 회차는 후보가 아니다 (기간 질문은 기간 안이면 후보) */
  private score(session: PlanSession, q: PlanQuestion, now: number): Pick[] {
    const termHits = session.turns.map(() => ({}) as Record<string, number>);
    for (const term of q.terms) {
      const t = term.toLowerCase();
      session.lines.forEach((text, i) => {
        const n = PlanSurvey.count(text, t);
        if (!n) return;
        const hits = termHits[session.turnOf[i] ?? 0];
        if (hits) hits[term] = (hits[term] ?? 0) + n;
      });
    }
    const sameCwd = !!q.cwd && session.cwd === q.cwd;
    const df = this.dfMap();
    const out: Pick[] = [];
    session.turns.forEach((turn, i) => {
      const end = turn.endAt ? Date.parse(turn.endAt) : Number.NaN;
      const start = turn.startAt ? Date.parse(turn.startAt) : end;
      if (q.window && (Number.isNaN(end) || end < q.window.since || start >= q.window.until))
        return;
      const matched = PlanSurvey.matchTargets(turn, q);
      const terms = termHits[i] ?? {};
      if (!matched.hits.length && !Object.keys(terms).length && !q.window) return;
      const targets: ScoreTarget[] = matched.hits.map((h) => ({
        ...h,
        df: df.get(`${h.kind}:${h.key}`) ?? 1,
      }));
      const { score } = PlanScore.of(
        {
          targets,
          terms,
          endAt: Number.isNaN(end) ? null : end,
          sameCwd,
          state: session.states[i] ?? null,
        },
        this.sessions.length,
        now,
      );
      out.push({
        session,
        sessionKey: session.key,
        turn,
        score,
        why: { targets: matched.keys, terms },
      });
    });
    return out;
  }

  private dfMap(): Map<string, number> {
    if (this.df) return this.df;
    const df = new Map<string, number>();
    for (const s of this.sessions) {
      for (const id of new Set(s.targets.map((t) => `${t.kind}:${t.key}`)))
        df.set(id, (df.get(id) ?? 0) + 1);
    }
    this.df = df;
    return df;
  }

  /** 질문의 대상이 회차의 대상과 맞는가: 같은 열쇠 · 파일 끝 이름 · 호스트(exact), 질문 낱말이 열쇠에 들면 exact 아님 */
  static matchTargets(
    turn: { targets: Turn['targets'] },
    q: PlanQuestion,
  ): { hits: Omit<ScoreTarget, 'df'>[]; keys: string[] } {
    const keys = new Set<string>();
    const hits: Omit<ScoreTarget, 'df'>[] = [];
    for (const want of q.targets) {
      const hit = turn.targets.find((t) => PlanSurvey.same(t, want));
      if (hit && !keys.has(`${hit.kind} ${hit.key}`)) {
        hits.push({ kind: hit.kind, key: hit.key, exact: true });
        keys.add(`${hit.kind} ${hit.key}`);
      }
    }
    for (const term of q.terms) {
      const t = term.toLowerCase();
      if (t.length < 4) continue;
      const hit = turn.targets.find((x) => x.kind !== 'command' && x.key.includes(t));
      if (hit && !keys.has(`${hit.kind} ${hit.key}`)) {
        hits.push({ kind: hit.kind, key: hit.key, exact: false });
        keys.add(`${hit.kind} ${hit.key}`);
      }
    }
    return { hits, keys: [...keys] };
  }

  private static same(t: { kind: Target['kind']; key: string }, want: QuestionTarget): boolean {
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
  selfCheck(n: number, now: number): { byTarget: number; byAsk: number; asked: number } {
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
      if (top.length && this.rankOf(s, { q: s.title, targets: top }, now, true) < 5) byTarget++;
      const words = PlanQuestionReader.words(s.title).slice(0, 6);
      if (words.length && this.rankOf(s, { q: words.join(' ') }, now, false) < 5) byAsk++;
    }
    return { byTarget: asked ? byTarget / asked : 0, byAsk: asked ? byAsk / asked : 0, asked };
  }

  private rankOf(
    s: PlanSession,
    input: { q: string; targets?: string[] },
    now: number,
    targetsOnly: boolean,
  ): number {
    const q = PlanQuestionReader.read(input, now);
    if (targetsOnly) q.terms = [];
    q.window = null;
    const order: PlanSession[] = [];
    for (const p of this.ask(q, now).picks) if (!order.includes(p.session)) order.push(p.session);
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
