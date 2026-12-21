import {
  PlanLearn,
  PlanQuestionReader,
  PlanScore,
  PlanSpread,
  type ScoreTarget,
} from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { SessionReadQuery } from '../read/session-read.query';
import { SessionTurnQuery } from '../read/session-turn.query';
import type { TurnRow, TurnTargetKind } from '../session.tables';
import { SessionEdgeQuery } from './session-edge.query';
import { SessionLearnQuery } from './session-learn.query';
import { SessionLexiconQuery } from './session-lexicon.query';
import { SessionPackQuery } from './session-pack.query';
import type { SessionPlanInput } from './session-plan.input';
import { type PlanPickRow, type PlanSignals, SessionPlanView } from './session-plan.view';

/** 맞은 대상 한 줄 (회차 · 종류 · 열쇠 · 질문과 같은 열쇠인지). 사전으로 더한 대상은 무게 · 까닭 (C3c) */
type TargetHit = {
  turn_id: string;
  kind: TurnTargetKind;
  key: string;
  exact: boolean;
  weight?: number;
  lex?: string;
};
/** 회차의 사실 + 세션 제목 · cwd */
type CandidateRow = Pick<
  TurnRow,
  'id' | 'session_id' | 'n' | 'seq_from' | 'seq_to' | 'start_at' | 'end_at' | 'ask' | 'decision'
> & { title: string | null; cwd: string | null };
/** 점수를 매긴 회차 (회차 id와 세션 열쇠를 함께) */
type Scored = Omit<PlanPickRow, 'section' | 'level'> & { turn_id: string; sessionKey: string };
/** 한 번의 계획에서 함께 쓰는 것 */
type Ctx = {
  spaceId: string;
  req: SessionPlanInput;
  now: number;
  hits: TargetHit[];
  words: { turn_id: string; term: string; n: number }[];
  df: Map<string, number>;
  sessions: number;
  window: PlanSignals['window'];
};

// context 계획 C2 · C3a · C3b의 고르기 (docs/세션.md 10장). AI 없이: ⓪ 질문의 신호 → ② 후보 회차(대상 · 낱말 · 기간) → ③ 점수(PlanScore,
// CLI의 plan-survey와 같은 식) → 관계로 한 걸음 넓히기(PlanSpread, C3a) → 위 20개 · 세션마다 3개 → 칸 · 예산으로 묶기(SessionPackQuery, C3b). 기록은 하지 않는다 (SessionPlanService가 작업 토큰일 때만)
@Injectable()
export class SessionPlanQuery extends BaseQuery {
  /** 낱말 · 대상마다 후보 수, 점수를 매길 회차 수 */
  private static readonly PER_SIGNAL = 300;
  private static readonly CANDIDATES = 400;
  private static readonly WORDS = 8;

  async plan(actor: Actor, req: SessionPlanInput): Promise<SessionPlanView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const now = Date.now();
    const question = PlanQuestionReader.read({ q: req.request }, now);
    const window =
      req.since || req.until
        ? { since: req.since ?? new Date(0), until: req.until ?? new Date(now + 1) }
        : question.window
          ? { since: new Date(question.window.since), until: new Date(question.window.until) }
          : null;
    const targets = [
      ...req.targets.map((t) => ({ kind: t.kind as TurnTargetKind | null, key: t.key })),
      ...question.targets.map((t) => ({ kind: t.kind, key: t.key.toLowerCase() })),
    ].filter((t, i, all) => all.findIndex((o) => o.kind === t.kind && o.key === t.key) === i);
    const terms = [...new Set([...req.terms, ...question.terms])].slice(0, SessionPlanQuery.WORDS);
    const named = targets.map((t) => (t.kind ? `${t.kind}:${t.key}` : t.key));
    const lexicon = await SessionLexiconQuery.expand(
      this.sql,
      spaceId,
      PlanSpread.termsOf(req.request),
      new Set(named),
    );
    const signals: PlanSignals = {
      terms,
      targets: named,
      window,
      cwd: req.cwd,
      lexicon: lexicon.map(PlanLearn.why),
    };

    const hits = await this.targetHits(spaceId, targets, terms, window);
    for (const l of lexicon) {
      const [kind, ...key] = l.target.split(':');
      const got = await this.targetHits(
        spaceId,
        [{ kind: kind as TurnTargetKind, key: key.join(':') }],
        [],
        window,
      );
      hits.push(...got.map((h) => ({ ...h, weight: PlanLearn.WEIGHT, lex: PlanLearn.why(l) })));
    }
    const words = await this.wordHits(spaceId, terms, window);
    const rough = new Map<string, number>();
    for (const h of hits)
      rough.set(h.turn_id, (rough.get(h.turn_id) ?? 0) + (h.exact ? 5 : 3) * (h.weight ?? 1));
    for (const w of words) rough.set(w.turn_id, (rough.get(w.turn_id) ?? 0) + Math.log(1 + w.n));
    let ids = [...rough.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, SessionPlanQuery.CANDIDATES)
      .map(([id]) => id);
    if (ids.length === 0 && window) ids = await this.inWindow(spaceId, window);
    const pack = {
      for: req.kind,
      budget: req.budget,
      ...(await SessionLearnQuery.sharesOf(this.sql, spaceId, req.kind)),
    };
    if (ids.length === 0) return new SessionPlanView(signals, [], 0, '', pack);

    const df = await SessionEdgeQuery.dfOf(this.sql, spaceId, hits);
    const [count] = await this.sql<{ n: number }[]>`
      SELECT count(DISTINCT t.session_id)::int AS n
        FROM session.turns t JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${spaceId}`;
    const ctx: Ctx = { spaceId, req, now, hits, words, df, sessions: count?.n ?? 0, window };
    const scored = await this.widen(ctx, await this.scoreTurns(ctx, ids));
    const capped = PlanScore.cap(scored, req.limit);
    const { picks, text } = await SessionPackQuery.pack(
      this.sql,
      capped.picks.map((p) => ({ ...p, section: 'ref' as const, level: null })),
      req.budget,
      pack.shares,
    );
    return new SessionPlanView(signals, picks, capped.more, text, pack);
  }

  /** 회차들의 기본 점수 (PlanScore, C2). 기간이 있으면 그 밖의 회차는 뺀다 */
  private async scoreTurns(ctx: Ctx, ids: readonly string[]): Promise<Scored[]> {
    if (ids.length === 0) return [];
    const rows = await this.sql<CandidateRow[]>`
      SELECT t.id, t.session_id, t.n, t.seq_from, t.seq_to, t.start_at, t.end_at, t.ask, t.decision,
             coalesce(s.given_title, s.title) AS title, s.cwd
        FROM session.turns t JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${ctx.spaceId} AND t.id = ANY(${ids}::uuid[]) ${this.windowOf(ctx.window)}`;
    const states = await SessionTurnQuery.statesOf(
      this.sql,
      rows.map((r) => [r.session_id, r.n] as const),
    );
    return rows.map((r) => {
      const best = new Map<string, ScoreTarget>();
      const lex = new Set<string>();
      for (const h of ctx.hits.filter((x) => x.turn_id === r.id)) {
        const id = `${h.kind}:${h.key}`;
        const prev = best.get(id);
        const w = h.weight ?? 1;
        if (!prev || (prev.weight ?? 1) < w || ((prev.weight ?? 1) === w && h.exact && !prev.exact))
          best.set(id, {
            kind: h.kind,
            key: h.key,
            df: ctx.df.get(id) ?? 1,
            exact: h.exact,
            weight: h.weight,
          });
        if (h.lex) lex.add(h.lex);
      }
      const termCounts: Record<string, number> = {};
      for (const w of ctx.words) if (w.turn_id === r.id) termCounts[w.term] = w.n;
      const state = states.get(`${r.session_id}:${r.n}`) ?? null;
      const at = r.end_at ?? r.start_at;
      const { score, why } = PlanScore.of(
        {
          targets: [...best.values()],
          terms: termCounts,
          endAt: at ? at.getTime() : null,
          sameCwd: ctx.req.cwd !== null && r.cwd !== null && r.cwd === ctx.req.cwd,
          state,
        },
        ctx.sessions,
        ctx.now,
      );
      why.push(...lex);
      return {
        turn_id: r.id,
        session_id: r.session_id,
        sessionKey: r.session_id,
        n: r.n,
        seq_from: r.seq_from,
        seq_to: r.seq_to,
        ask: r.ask,
        decision: r.decision,
        title: r.title,
        at,
        state,
        score,
        why,
        via: 'direct' as const,
        link: null,
        stale_by: null,
      };
    });
  }

  /**
   * C3a 관계로 넓히기: 위 SEEDS개 씨앗에서 한 걸음 (SessionEdgeQuery), 닿은 회차에 β · 무게 · 세기 · 씨앗 점수의
   * 가장 큰 것을 더하고, 같은 드문 대상을 나중 회차가 다시 쓴 씨앗은 감점한다 (PlanSpread)
   */
  private async widen(ctx: Ctx, scored: Scored[]): Promise<Scored[]> {
    if (scored.length === 0) return scored;
    const seeds = [...scored].sort((a, b) => b.score - a.score).slice(0, PlanSpread.SEEDS);
    const { edges, stale } = await SessionEdgeQuery.around(
      this.sql,
      ctx.spaceId,
      seeds.map((p) => ({ turnId: p.turn_id, sessionId: p.session_id, score: p.score })),
      ctx.sessions,
    );
    const spread = PlanSpread.spread(new Map(scored.map((p) => [p.turn_id, p.score])), edges);
    const known = new Set(scored.map((p) => p.turn_id));
    const added = (
      await this.scoreTurns(
        ctx,
        [...spread.keys()].filter((id) => !known.has(id)),
      )
    ).map((p) => ({ ...p, via: 'spread' as const }));
    const all = new Map([...scored, ...added].map((p) => [p.turn_id, p]));
    for (const [to, s] of spread) {
      const p = all.get(to);
      const seed = all.get(s.from);
      if (!p || !seed) continue;
      p.score += s.add;
      p.why = [...p.why, PlanSpread.why(s)];
      p.link ??= { session_id: seed.session_id, n: seed.n, kind: s.kind };
    }
    for (const [from, label] of stale) {
      const p = all.get(from);
      if (!p) continue;
      const later = edges.find((e) => e.kind === 'later' && e.from === from);
      const to = later ? all.get(later.to) : undefined;
      p.score -= PlanSpread.STALE;
      p.why = [...p.why, PlanSpread.staleWhy(label)];
      p.stale_by = to ? { session_id: to.session_id, n: to.n } : null;
    }
    return [...all.values()];
  }

  /** 대상으로 맞은 회차: 질문의 대상(같은 열쇠 · 파일 끝 · 사이트 아래)과, 질문 낱말이 든 열쇠(명령 빼고) */
  private async targetHits(
    spaceId: string,
    targets: readonly { kind: TurnTargetKind | null; key: string }[],
    terms: readonly string[],
    window: PlanSignals['window'],
  ): Promise<TargetHit[]> {
    const sql = this.sql;
    const scope = sql`s.space_id = ${spaceId} ${this.windowOf(window)}`;
    const out: TargetHit[] = [];
    for (const t of targets) {
      const esc = SessionReadQuery.escape(t.key);
      const near =
        t.kind === 'site'
          ? sql`OR tt.key LIKE ${`${esc}/%`}`
          : t.kind === 'file' || (t.kind === null && !t.key.startsWith('/'))
            ? sql`OR tt.key LIKE ${`%/${esc}`}`
            : sql``;
      out.push(
        ...(await sql<TargetHit[]>`
          SELECT DISTINCT tt.turn_id, tt.kind, tt.key, true AS exact
            FROM session.turn_targets tt
            JOIN session.turns t ON t.id = tt.turn_id
            JOIN session.sessions s ON s.id = t.session_id
           WHERE ${scope} ${t.kind === null ? sql`` : sql`AND tt.kind = ${t.kind}`}
             AND (tt.key = ${t.key} ${near})
           LIMIT ${SessionPlanQuery.PER_SIGNAL}`),
      );
    }
    for (const term of terms.filter((w) => w.length >= 4)) {
      out.push(
        ...(await sql<TargetHit[]>`
          SELECT DISTINCT tt.turn_id, tt.kind, tt.key, false AS exact
            FROM session.turn_targets tt
            JOIN session.turns t ON t.id = tt.turn_id
            JOIN session.sessions s ON s.id = t.session_id
           WHERE ${scope} AND tt.kind <> 'command'
             AND tt.key LIKE ${`%${SessionReadQuery.escape(term.toLowerCase())}%`}
           LIMIT ${SessionPlanQuery.PER_SIGNAL}`),
      );
    }
    return out;
  }

  /** 낱말마다 회차 안의 줄에서 나온 수 */
  private async wordHits(spaceId: string, terms: readonly string[], window: PlanSignals['window']) {
    const sql = this.sql;
    const out: { turn_id: string; term: string; n: number }[] = [];
    for (const term of terms) {
      const rows = await sql<{ turn_id: string; n: number }[]>`
        SELECT t.id AS turn_id, count(*)::int AS n
          FROM session.lines l
          JOIN session.sessions s ON s.id = l.session_id
          JOIN session.turns t ON t.session_id = l.session_id AND l.seq BETWEEN t.seq_from AND t.seq_to
         WHERE s.space_id = ${spaceId} ${this.windowOf(window)}
           AND l.text LIKE ${`%${SessionReadQuery.escape(term)}%`}
         GROUP BY t.id ORDER BY n DESC LIMIT ${SessionPlanQuery.PER_SIGNAL}`;
      out.push(...rows.map((r) => ({ ...r, term })));
    }
    return out;
  }

  /** 기간만 있는 물음 ("어제 뭐 했지"): 그 기간의 최근 회차 */
  private async inWindow(spaceId: string, window: NonNullable<PlanSignals['window']>) {
    const rows = await this.sql<{ id: string }[]>`
      SELECT t.id FROM session.turns t JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${spaceId} ${this.windowOf(window)}
       ORDER BY coalesce(t.end_at, t.start_at) DESC NULLS LAST LIMIT 60`;
    return rows.map((r) => r.id);
  }

  /** 회차가 기간에 걸치는지 (별칭 t) */
  private windowOf(window: PlanSignals['window']) {
    const sql = this.sql;
    return window === null
      ? sql``
      : sql`AND coalesce(t.end_at, t.start_at) >= ${window.since}
            AND coalesce(t.start_at, t.end_at) < ${window.until}`;
  }
}
