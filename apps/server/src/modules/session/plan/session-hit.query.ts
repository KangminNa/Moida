import { Injectable } from '@nestjs/common';
import { BaseQuery } from '../../platform';
import { SessionReadQuery } from '../read/session-read.query';
import type { TurnTargetKind } from '../session.tables';
import type { PlanSignals } from './session-plan.view';

/** 맞은 대상 한 줄 (회차 · 종류 · 열쇠 · 질문과 같은 열쇠인지). 사전으로 더한 대상은 무게 · 까닭 (C3c) */
export type TargetHit = {
  turn_id: string;
  kind: TurnTargetKind;
  key: string;
  exact: boolean;
  weight?: number;
  lex?: string;
};

// context 계획의 ② 후보 찾기 (C2, docs/세션.md 10장): 대상 색인 · 줄의 낱말 · 기간으로 회차를 모은다. AI 없음
@Injectable()
export class SessionHitQuery extends BaseQuery {
  /** 낱말 · 대상마다 후보 수 */
  private static readonly PER_SIGNAL = 300;

  /** 대상으로 맞은 회차: 질문의 대상(같은 열쇠 · 파일 끝 · 사이트 아래 · 앱의 상대)과, 질문 낱말이 든 열쇠(명령 빼고) */
  static async targetHits(
    sql: BaseQuery['sql'],
    spaceId: string,
    targets: readonly { kind: TurnTargetKind | null; key: string }[],
    terms: readonly string[],
    window: PlanSignals['window'],
  ): Promise<TargetHit[]> {
    const scope = sql`s.space_id = ${spaceId} ${SessionHitQuery.windowOf(sql, window)}`;
    const out: TargetHit[] = [];
    for (const t of targets) {
      const esc = SessionReadQuery.escape(t.key);
      const near =
        t.kind === 'site' || t.kind === 'app'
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
           LIMIT ${SessionHitQuery.PER_SIGNAL}`),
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
           LIMIT ${SessionHitQuery.PER_SIGNAL}`),
      );
    }
    return out;
  }

  /** 낱말마다 회차 안의 줄에서 나온 수 */
  static async wordHits(
    sql: BaseQuery['sql'],
    spaceId: string,
    terms: readonly string[],
    window: PlanSignals['window'],
  ) {
    const out: { turn_id: string; term: string; n: number }[] = [];
    for (const term of terms) {
      const rows = await sql<{ turn_id: string; n: number }[]>`
        SELECT t.id AS turn_id, count(*)::int AS n
          FROM session.lines l
          JOIN session.sessions s ON s.id = l.session_id
          JOIN session.turns t ON t.session_id = l.session_id AND l.seq BETWEEN t.seq_from AND t.seq_to
         WHERE s.space_id = ${spaceId} ${SessionHitQuery.windowOf(sql, window)}
           AND l.text LIKE ${`%${SessionReadQuery.escape(term)}%`}
         GROUP BY t.id ORDER BY n DESC LIMIT ${SessionHitQuery.PER_SIGNAL}`;
      out.push(...rows.map((r) => ({ ...r, term })));
    }
    return out;
  }

  /** 기간만 있는 물음 ("어제 뭐 했지"): 그 기간의 최근 회차 */
  static async inWindow(
    sql: BaseQuery['sql'],
    spaceId: string,
    window: NonNullable<PlanSignals['window']>,
  ) {
    const rows = await sql<{ id: string }[]>`
      SELECT t.id FROM session.turns t JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${spaceId} ${SessionHitQuery.windowOf(sql, window)}
       ORDER BY coalesce(t.end_at, t.start_at) DESC NULLS LAST LIMIT 60`;
    return rows.map((r) => r.id);
  }

  /** 회차가 기간에 걸치는지 (별칭 t) */
  static windowOf(sql: BaseQuery['sql'], window: PlanSignals['window']) {
    return window === null
      ? sql``
      : sql`AND coalesce(t.end_at, t.start_at) >= ${window.since}
            AND coalesce(t.start_at, t.end_at) < ${window.until}`;
  }
}
