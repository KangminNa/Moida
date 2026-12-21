import type { PlanQuestion } from './plan-question';
import { PlanScore } from './plan-score';
import { PlanSpread, type SpreadEdge } from './plan-spread';
import type { Pick, PlanSession } from './plan-survey';
import type { Turn } from './turns';

/** 회차 하나의 자리 */
type At = { s: PlanSession; i: number };

// C0 조사의 관계로 넓히기 (C3a, docs/세션.md 10장). 서버의 SessionEdgeQuery를 메모리에서 흉내 낸다.
// 이 컴퓨터의 파일만 있으니 같은 대화(chat) · 함께 읽힘(read)은 없고 부모 · 나중에 고침 · 같은 대상 · 비슷한 질문만 본다
export class SurveySpread {
  private targets: Map<string, At[]> | null = null;
  private writes: Map<string, At[]> | null = null;
  private words: Map<string, Set<PlanSession>> | null = null;

  constructor(
    private readonly sessions: readonly PlanSession[],
    private readonly df: ReadonlyMap<string, number>,
  ) {}

  apply(all: readonly Pick[], q: PlanQuestion, now: number): Pick[] {
    const out = new Map<string, Pick>();
    for (const p of all)
      out.set(SurveySpread.key(p.session, p.turn), { ...p, why: { ...p.why, extra: [] } });
    const seeds = [...all].sort((a, b) => b.score - a.score).slice(0, PlanSpread.SEEDS);
    const edges: SpreadEdge[] = [];
    const stale = new Map<string, string>();
    for (const seed of seeds) {
      const from = SurveySpread.key(seed.session, seed.turn);
      const i = seed.session.turns.indexOf(seed.turn);
      edges.push(
        ...this.parentEdges(from, seed.session),
        ...this.targetEdges(from, seed.session, i),
      );
      edges.push(...this.askEdges(from, seed.session));
      const later = this.later(seed.session, i);
      if (later) {
        edges.push({ from, to: later.to, kind: 'later', strength: 1, label: later.label });
        stale.set(from, later.label);
      }
    }
    const base = new Map([...out].map(([k, p]) => [k, p.score]));
    for (const [to, s] of PlanSpread.spread(base, edges)) {
      const p = out.get(to) ?? this.blank(to, q, now);
      if (!p) continue;
      p.score += s.add;
      p.why.extra?.push(PlanSpread.why(s));
      out.set(to, p);
    }
    for (const [k, label] of stale) {
      const p = out.get(k);
      if (!p) continue;
      p.score -= PlanSpread.STALE;
      p.why.extra?.push(PlanSpread.staleWhy(label));
    }
    return [...out.values()];
  }

  static key(s: PlanSession, turn: { n: number }): string {
    return `${s.key}#${turn.n}`;
  }

  /** 증거 없이 관계로만 닿은 회차의 기본 점수 (최근 · cwd · 해결됨). 기간 밖이면 없음 */
  private blank(key: string, q: PlanQuestion, now: number): Pick | null {
    const at = key.lastIndexOf('#');
    const s = this.sessions.find((x) => x.key === key.slice(0, at));
    const n = Number(key.slice(at + 1));
    const i = s ? s.turns.findIndex((t) => t.n === n) : -1;
    const turn = s?.turns[i];
    if (!s || !turn) return null;
    const end = turn.endAt ? Date.parse(turn.endAt) : null;
    if (q.window && (end === null || end < q.window.since || end >= q.window.until)) return null;
    const { score } = PlanScore.of(
      {
        targets: [],
        terms: {},
        endAt: end,
        sameCwd: !!q.cwd && s.cwd === q.cwd,
        state: s.states[i] ?? null,
      },
      this.sessions.length,
      now,
    );
    return {
      session: s,
      sessionKey: s.key,
      turn,
      score,
      why: { targets: [], terms: {}, extra: [] },
    };
  }

  private parentEdges(from: string, seed: PlanSession): SpreadEdge[] {
    return this.sessions
      .filter(
        (s) =>
          s !== seed &&
          ((!!seed.sourceId && s.parentSourceId === seed.sourceId) ||
            (!!s.sourceId && seed.parentSourceId === s.sourceId)),
      )
      .map((s) => SurveySpread.lastAsked(s))
      .filter((to): to is string => to !== null)
      .map((to) => ({ from, to, kind: 'parent' as const, strength: 1, label: 'parent' }));
  }

  private targetEdges(from: string, seed: PlanSession, i: number): SpreadEdge[] {
    const turn = seed.turns[i];
    if (!turn) return [];
    const index = this.targetIndex();
    const shared = new Map<
      string,
      { kind: Turn['targets'][number]['kind']; df: number; key: string }[]
    >();
    for (const t of turn.targets) {
      const id = `${t.kind}:${t.key}`;
      for (const at of index.get(id) ?? []) {
        if (at.s === seed) continue;
        const to = SurveySpread.key(at.s, at.s.turns[at.i] as Turn);
        const list = shared.get(to) ?? [];
        if (!list.some((x) => x.key === id))
          list.push({ kind: t.kind, df: this.df.get(id) ?? 1, key: id });
        shared.set(to, list);
      }
    }
    return [...shared]
      .map(([to, list]) => ({
        from,
        to,
        kind: 'target' as const,
        strength: PlanSpread.targetStrength(list, this.sessions.length),
        label: list[0]?.key ?? '',
      }))
      .sort((a, b) => b.strength - a.strength)
      .slice(0, 10);
  }

  private askEdges(from: string, seed: PlanSession): SpreadEdge[] {
    const index = this.wordIndex();
    const idf = new Map<string, number>();
    for (const w of new Set(seed.terms.flat())) {
      const df = index.get(w)?.size ?? 0;
      if (PlanSpread.rareWord(df, this.sessions.length))
        idf.set(w, PlanScore.idf(this.sessions.length, df));
    }
    const shared = new Map<PlanSession, string[]>();
    for (const w of idf.keys())
      for (const s of index.get(w) ?? [])
        if (s !== seed) shared.set(s, [...(shared.get(s) ?? []), w]);
    const out: SpreadEdge[] = [];
    for (const [s, words] of shared) {
      const strength = PlanSpread.overlap(idf, words);
      if (strength <= 0) continue;
      let best = -1;
      let most = 0;
      s.terms.forEach((ts, i) => {
        const n = ts.filter((w) => words.includes(w)).length;
        if (n >= most && n > 0) [best, most] = [i, n];
      });
      const turn = s.turns[best];
      if (turn)
        out.push({
          from,
          to: SurveySpread.key(s, turn),
          kind: 'ask',
          strength,
          label: words.slice(0, 3).join(' · '),
        });
    }
    return out.sort((a, b) => b.strength - a.strength).slice(0, 10);
  }

  /** 이 회차가 쓴 드문 대상을 나중에 다시 쓴 가장 늦은 회차 */
  private later(seed: PlanSession, i: number): { to: string; label: string } | null {
    const turn = seed.turns[i];
    const end = turn?.endAt ? Date.parse(turn.endAt) : Number.NaN;
    if (!turn || Number.isNaN(end)) return null;
    let best: { to: string; label: string; at: number } | null = null;
    for (const t of turn.targets) {
      if (t.verb !== 'write' || !SurveySpread.WRITTEN.has(t.kind)) continue;
      const id = `${t.kind}:${t.key}`;
      for (const at of this.writeIndex().get(id) ?? []) {
        const other = at.s.turns[at.i];
        const when = other?.endAt ? Date.parse(other.endAt) : Number.NaN;
        if (!other || other === turn || !(when > end) || (best && best.at >= when)) continue;
        best = { to: SurveySpread.key(at.s, other), label: id, at: when };
      }
    }
    return best && { to: best.to, label: best.label };
  }

  private static readonly WRITTEN = new Set(['file', 'repo', 'pr']);

  private static lastAsked(s: PlanSession): string | null {
    const turn = [...s.turns].reverse().find((t) => t.ask !== null) ?? s.turns.at(-1);
    return turn ? SurveySpread.key(s, turn) : null;
  }

  private rare(id: string): boolean {
    return (this.df.get(id) ?? 0) <= PlanSpread.DF_MAX;
  }

  private targetIndex(): Map<string, At[]> {
    if (this.targets) return this.targets;
    this.targets = this.index((t) => t.kind !== 'command');
    return this.targets;
  }

  private writeIndex(): Map<string, At[]> {
    if (this.writes) return this.writes;
    this.writes = this.index((t) => t.verb === 'write' && SurveySpread.WRITTEN.has(t.kind));
    return this.writes;
  }

  private index(keep: (t: Turn['targets'][number]) => boolean): Map<string, At[]> {
    const out = new Map<string, At[]>();
    for (const s of this.sessions)
      s.turns.forEach((turn, i) => {
        for (const t of turn.targets) {
          const id = `${t.kind}:${t.key}`;
          if (!keep(t) || !this.rare(id)) continue;
          const list = out.get(id) ?? [];
          if (!list.some((x) => x.s === s && x.i === i)) list.push({ s, i });
          out.set(id, list);
        }
      });
    return out;
  }

  private wordIndex(): Map<string, Set<PlanSession>> {
    if (this.words) return this.words;
    const out = new Map<string, Set<PlanSession>>();
    for (const s of this.sessions)
      for (const w of new Set(s.terms.flat())) out.set(w, (out.get(w) ?? new Set()).add(s));
    this.words = out;
    return out;
  }
}
