import { PlanQuestionReader, PlanScore, type ScoreTarget } from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { SessionReadQuery } from '../read/session-read.query';
import { SessionTurnQuery } from '../read/session-turn.query';
import type { TurnRow, TurnTargetKind } from '../session.tables';
import type { SessionPlanInput } from './session-plan.input';
import { type PlanPickRow, type PlanSignals, SessionPlanView } from './session-plan.view';

/** 맞은 대상 한 줄 (회차 · 종류 · 열쇠 · 질문과 같은 열쇠인지) */
type TargetHit = { turn_id: string; kind: TurnTargetKind; key: string; exact: boolean };
/** 회차의 사실 + 세션 제목 · cwd */
type CandidateRow = Pick<
  TurnRow,
  'id' | 'session_id' | 'n' | 'seq_from' | 'seq_to' | 'start_at' | 'end_at' | 'ask' | 'decision'
> & { title: string | null; cwd: string | null };

// context 계획 C2의 고르기 (docs/세션.md 10장). AI 없이: ⓪ 질문의 신호 → ② 후보 회차(대상 · 낱말 · 기간) → ③ 점수(PlanScore,
// CLI의 plan-survey와 같은 식) → 위 20개 · 세션마다 3개. 기록은 하지 않는다 (SessionPlanService가 작업 토큰일 때만)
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
    const signals: PlanSignals = {
      terms,
      targets: targets.map((t) => (t.kind ? `${t.kind}:${t.key}` : t.key)),
      window,
      cwd: req.cwd,
    };

    const hits = await this.targetHits(spaceId, targets, terms, window);
    const words = await this.wordHits(spaceId, terms, window);
    const rough = new Map<string, number>();
    for (const h of hits) rough.set(h.turn_id, (rough.get(h.turn_id) ?? 0) + (h.exact ? 5 : 3));
    for (const w of words) rough.set(w.turn_id, (rough.get(w.turn_id) ?? 0) + Math.log(1 + w.n));
    let ids = [...rough.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, SessionPlanQuery.CANDIDATES)
      .map(([id]) => id);
    if (ids.length === 0 && window) ids = await this.inWindow(spaceId, window);
    if (ids.length === 0) return new SessionPlanView(signals, [], 0);

    const rows = await this.sql<CandidateRow[]>`
      SELECT t.id, t.session_id, t.n, t.seq_from, t.seq_to, t.start_at, t.end_at, t.ask, t.decision,
             coalesce(s.given_title, s.title) AS title, s.cwd
        FROM session.turns t JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${spaceId} AND t.id = ANY(${ids}::uuid[])`;
    const states = await SessionTurnQuery.statesOf(
      this.sql,
      rows.map((r) => [r.session_id, r.n] as const),
    );
    const df = await this.dfOf(spaceId, hits);
    const [count] = await this.sql<{ n: number }[]>`
      SELECT count(DISTINCT t.session_id)::int AS n
        FROM session.turns t JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${spaceId}`;

    const scored = rows.map((r) => {
      const mine = hits.filter((h) => h.turn_id === r.id);
      const best = new Map<string, ScoreTarget>();
      for (const h of mine) {
        const id = `${h.kind}:${h.key}`;
        const prev = best.get(id);
        if (!prev || (h.exact && !prev.exact))
          best.set(id, { kind: h.kind, key: h.key, df: df.get(id) ?? 1, exact: h.exact });
      }
      const termCounts: Record<string, number> = {};
      for (const w of words) if (w.turn_id === r.id) termCounts[w.term] = w.n;
      const state = states.get(`${r.session_id}:${r.n}`) ?? null;
      const at = r.end_at ?? r.start_at;
      const { score, why } = PlanScore.of(
        {
          targets: [...best.values()],
          terms: termCounts,
          endAt: at ? at.getTime() : null,
          sameCwd: req.cwd !== null && r.cwd !== null && r.cwd === req.cwd,
          state,
        },
        count?.n ?? 0,
        now,
      );
      const pick: PlanPickRow & { sessionKey: string } = {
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
      };
      return pick;
    });
    const { picks, more } = PlanScore.cap(scored, req.limit);
    return new SessionPlanView(signals, picks, more);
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

  /** 대상마다 그 대상을 쓴 세션 수 (IDF의 df) */
  private async dfOf(spaceId: string, hits: readonly TargetHit[]): Promise<Map<string, number>> {
    const pairs = [...new Map(hits.map((h) => [`${h.kind}:${h.key}`, h])).values()];
    if (pairs.length === 0) return new Map();
    const rows = await this.sql<{ kind: string; key: string; df: number }[]>`
      SELECT tt.kind, tt.key, count(DISTINCT t.session_id)::int AS df
        FROM session.turn_targets tt
        JOIN session.turns t ON t.id = tt.turn_id
        JOIN session.sessions s ON s.id = t.session_id
        JOIN unnest(${pairs.map((p) => p.kind)}::text[], ${pairs.map((p) => p.key)}::text[]) AS q(kind, key)
          ON tt.kind = q.kind AND tt.key = q.key
       WHERE s.space_id = ${spaceId}
       GROUP BY tt.kind, tt.key`;
    return new Map(rows.map((r) => [`${r.kind}:${r.key}`, r.df]));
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
