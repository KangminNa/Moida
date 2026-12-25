import { TurnState, type TurnStateKind } from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, TeamPeople } from '../../platform';
import type { TurnRow, TurnTargetKind } from '../session.tables';
import { SessionShareQuery } from '../share/session-share.query';
import type { SessionTarget, SessionTrailInput } from './session-read.input';
import { SessionReadQuery } from './session-read.query';
import { SessionTrailView, type TrailEventRow, type TurnOutlineRow } from './session-read.view';

/** 판정에 쓰는 회차의 사실 */
type Facts = Pick<TurnRow, 'session_id' | 'n' | 'ask' | 'ended_failed' | 'interrupted'> & {
  targets: { kind: TurnTargetKind; key: string }[];
};

// 회차 읽기 (context 계획 C1, docs/세션.md 10장). 표에는 사실만 있고, 해결 · 미해결은 읽을 때 다음 회차와 견줘
// TurnState(@moida/transcript, CLI와 같은 것)가 정한다. 대상의 이력(session_trail)은 세션을 가로질러 회차마다
@Injectable()
export class SessionTurnQuery extends BaseQuery {
  /** 목차의 회차 수 · 회차마다 견줄 대상 수 */
  static readonly TURNS = 200;
  private static readonly KEEP = 30;

  constructor(
    db: Database,
    private readonly people: TeamPeople,
  ) {
    super(db);
  }

  /** 대상 하나의 이력: 그 대상에 손댄 회차를 최근 것부터, 회차마다 판정과 함께 */
  async trail(actor: Actor, req: SessionTrailInput): Promise<SessionTrailView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const sql = this.sql;
    const hidden = await SessionShareQuery.hiddenFrom(sql, actor, spaceId);
    const rows = await sql<
      (Omit<TrailEventRow, 'state' | 'why' | 'person'> & { owner_id: string | null })[]
    >`
      SELECT t.session_id, s.owner_id, t.n, coalesce(t.start_at, t.end_at) AS at, t.ask,
             coalesce(s.given_title, s.title) AS title,
             array_agg(DISTINCT tt.verb ORDER BY tt.verb) AS verbs, sum(tt.failed)::int AS failed
        FROM session.turn_targets tt
        JOIN session.turns t ON t.id = tt.turn_id
        JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${spaceId} AND s.id <> ALL(${hidden}::uuid[])
         AND ${SessionTurnQuery.match(sql, req.target)}
         ${req.verb === null ? sql`` : sql`AND tt.verb = ${req.verb}`}
         ${req.since === null ? sql`` : sql`AND coalesce(t.end_at, t.start_at) >= ${req.since}`}
       GROUP BY t.id, s.id
       ORDER BY coalesce(t.start_at, t.end_at) DESC NULLS LAST, t.id DESC
       LIMIT ${req.limit}`;
    const facts = await SessionTurnQuery.factsOf(
      this.sql,
      rows.flatMap((r) => [[r.session_id, r.n] as const, [r.session_id, r.n + 1] as const]),
    );
    const at = SessionTurnQuery.finder(facts);
    const names = await this.people.of(actor);
    return new SessionTrailView(
      `${req.target.kind}:${req.target.key}`,
      rows.map((r) => {
        const self = at(r.session_id, r.n);
        const view = self ? SessionTurnQuery.stateOf(self, at(r.session_id, r.n + 1)) : null;
        const person = names.nameOf(r.owner_id);
        return { ...r, person, state: view?.state ?? 'open', why: view?.why ?? '마지막 회차' };
      }),
    );
  }

  /** 세션 하나의 회차 (목차, 200개까지). 대상은 무게 순으로 견주고 화면 · 도구에는 다섯만 */
  static async turnsOf(sql: BaseQuery['sql'], sessionId: string): Promise<TurnOutlineRow[]> {
    const rows = await sql<(Omit<TurnOutlineRow, 'state' | 'why'> & Facts)[]>`
      SELECT t.session_id, t.n, t.seq_from, t.seq_to, t.start_at, t.end_at, t.ask, t.decision, t.errors,
             t.ended_failed, t.interrupted,
             coalesce((SELECT jsonb_agg(jsonb_build_object('kind', g.kind, 'key', g.key, 'verbs', g.verbs, 'failed', g.failed)
                         ORDER BY g.weight DESC, g.first) FROM (
               SELECT kind, key, array_agg(verb ORDER BY verb) AS verbs, sum(failed)::int AS failed,
                      sum(weight) AS weight, min(first_seq) AS first
                 FROM session.turn_targets WHERE turn_id = t.id
                GROUP BY kind, key ORDER BY 5 DESC, 6 LIMIT ${SessionTurnQuery.KEEP}) g), '[]'::jsonb) AS targets
        FROM session.turns t WHERE t.session_id = ${sessionId}
       ORDER BY t.n LIMIT ${SessionTurnQuery.TURNS + 1}`;
    return rows.slice(0, SessionTurnQuery.TURNS).map((r, i) => {
      const { state, why } = SessionTurnQuery.stateOf(r, rows[i + 1] ?? null);
      return { ...r, state, why };
    });
  }

  /** 이 대상에 맞는 대상 줄 (별칭 tt). 파일은 끝부분도, 앱은 상대까지 */
  static match(sql: BaseQuery['sql'], target: SessionTarget) {
    const near = target.near;
    return sql`tt.kind = ${target.kind} AND (tt.key = ${target.key}
      ${near === null ? sql`` : sql`OR tt.key LIKE ${near}`})`;
  }

  /** 회차마다 판정 (열쇠 "세션 id:n"). 다음 회차까지 읽어 견준다 (context 계획 C2의 점수) */
  static async statesOf(
    sql: BaseQuery['sql'],
    keys: readonly (readonly [string, number])[],
  ): Promise<Map<string, TurnStateKind>> {
    const facts = await SessionTurnQuery.factsOf(
      sql,
      keys.flatMap(([id, n]) => [[id, n] as const, [id, n + 1] as const]),
    );
    const at = SessionTurnQuery.finder(facts);
    const out = new Map<string, TurnStateKind>();
    for (const [id, n] of keys) {
      const self = at(id, n);
      if (self) out.set(`${id}:${n}`, SessionTurnQuery.stateOf(self, at(id, n + 1)).state);
    }
    return out;
  }

  /** 회차로 바로 찾기: 후보가 수천 개일 때 목록을 매번 훑지 않는다 */
  private static finder(facts: readonly Facts[]) {
    const all = new Map(facts.map((f) => [`${f.session_id}:${f.n}`, f]));
    return (id: string, n: number): Facts | null => all.get(`${id}:${n}`) ?? null;
  }

  private static async factsOf(
    sql: BaseQuery['sql'],
    asked: readonly (readonly [string, number])[],
  ): Promise<Facts[]> {
    if (asked.length === 0) return [];
    const keys = [...new Map(asked.map((k) => [k.join(':'), k])).values()];
    return sql<Facts[]>`
      SELECT t.session_id, t.n, t.ask, t.ended_failed, t.interrupted,
             coalesce((SELECT jsonb_agg(jsonb_build_object('kind', x.kind, 'key', x.key)) FROM (
               SELECT kind, key FROM session.turn_targets WHERE turn_id = t.id
                GROUP BY kind, key ORDER BY sum(weight) DESC LIMIT ${SessionTurnQuery.KEEP}) x), '[]'::jsonb) AS targets
        FROM session.turns t
        JOIN unnest(${keys.map((k) => k[0])}::uuid[], ${keys.map((k) => k[1])}::int[]) AS k(session_id, n)
          ON t.session_id = k.session_id AND t.n = k.n`;
  }

  private static stateOf(turn: Facts, next: Facts | null) {
    const shape = (f: Facts) => ({
      ask: f.ask,
      endedFailed: f.ended_failed,
      interrupted: f.interrupted,
      targets: f.targets,
    });
    return TurnState.of(shape(turn), next ? shape(next) : null);
  }
}
