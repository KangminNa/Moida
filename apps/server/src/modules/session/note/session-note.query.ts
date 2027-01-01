import type { PackNote } from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import { SessionReadQuery } from '../read/session-read.query';
import type { NoteKind } from '../session.tables';
import { type NoteListRow, SessionNoteListView } from './session-note.view';

/** 켜져 있는 결론 하나 */
export type NoteItem = { id: string; kind: NoteKind; text: string; n: number };

/** 지난 세션의 결론 읽기 (docs/세션.md 13장). 숨길 세션은 부르는 쪽이 세션을 고를 때 이미 뺐다 */
@Injectable()
export class SessionNoteQuery extends BaseQuery {
  private static readonly LISTED = 200;

  /** 세션들의 켜진 결론 (회차 차례). 카드와 묶음이 쓴다 */
  static async of(
    sql: BaseQuery['sql'],
    spaceId: string,
    sessionIds: readonly string[],
  ): Promise<PackNote[]> {
    if (sessionIds.length === 0) return [];
    const rows = await sql<(Omit<PackNote, 'at'> & { at: Date | null })[]>`
      SELECT o.session_id AS "sessionId", o.kind, o.note AS text, o.n,
             coalesce(s.given_title, s.title) AS title, coalesce(t.end_at, t.start_at) AS at
        FROM session.notes o JOIN session.sessions s ON s.id = o.session_id
        LEFT JOIN session.turns t ON t.session_id = o.session_id AND t.n = o.n
       WHERE o.space_id = ${spaceId} AND o.session_id = ANY(${sessionIds}::uuid[]) AND o.state = 'active'
       ORDER BY o.session_id, o.n, o.id`;
    return rows.map((r) => ({ ...r, at: r.at?.getTime() ?? null }));
  }

  /** 이어 읽을 때 모델에게 견줄 것으로 줄 결론 */
  async known(spaceId: string, sessionId: string): Promise<readonly NoteItem[]> {
    return await this.sql<NoteItem[]>`
      SELECT id, kind, note AS text, n FROM session.notes
       WHERE space_id = ${spaceId} AND session_id = ${sessionId} AND state = 'active' ORDER BY n, id`;
  }

  /** 세션 화면: 켜진 것과 사람이 끈 것. 다른 세션에서 끝난 줄도. 새 글로 바뀐 옛 줄 · 같은 세션에서 뒤집힌 줄은 빼고 */
  async list(actor: Actor, sessionId: string): Promise<SessionNoteListView> {
    actor.assertPerson();
    const spaceId = SessionReadQuery.spaceOf(actor);
    const [session] = await this.sql<{ owner_id: string | null }[]>`
      SELECT owner_id FROM session.sessions WHERE space_id = ${spaceId} AND id = ${sessionId}`;
    if (!session) throw new NotFound('세션을 찾을 수 없어요');
    const rows = await this.sql<NoteListRow[]>`
      SELECT o.id, o.kind, o.note, o.n, t.seq_from AS line, o.state, o.written_by, o.version,
             o.ended_session_id, o.ended_n, o.ended_how, coalesce(e.given_title, e.title) AS ended_title,
             coalesce(et.start_at, e.last_at) AS ended_at, et.seq_from AS ended_line
        FROM session.notes o LEFT JOIN session.turns t ON t.session_id = o.session_id AND t.n = o.n
        LEFT JOIN session.sessions e ON e.id = o.ended_session_id
        LEFT JOIN session.turns et ON et.session_id = o.ended_session_id AND et.n = o.ended_n
       WHERE o.space_id = ${spaceId} AND o.session_id = ${sessionId}
         AND (o.state = 'active' OR ((o.closed_by = 'person' OR o.ended_session_id IS NOT NULL) AND o.replaced_by IS NULL))
       ORDER BY o.n, o.id LIMIT ${SessionNoteQuery.LISTED}`;
    return new SessionNoteListView(rows, SessionNoteQuery.editable(actor, session.owner_id));
  }

  /** 고칠 수 있는 결론인가: 내 세션의 것이거나 관리자. 어느 세션의 것인지 돌려준다 */
  async assertEditable(actor: Actor, id: string): Promise<string> {
    actor.assertPerson();
    const [row] = await this.sql<{ session_id: string; owner_id: string | null }[]>`
      SELECT o.session_id, s.owner_id FROM session.notes o JOIN session.sessions s ON s.id = o.session_id
       WHERE o.space_id = ${actor.requireSpace()} AND o.id = ${id}`;
    if (!row) throw new NotFound('결론을 찾을 수 없어요');
    if (!SessionNoteQuery.editable(actor, row.owner_id)) actor.assertOwner();
    return row.session_id;
  }

  /** 관리자(ownerId null)는 모두, 팀원은 자기 세션의 것 */
  private static editable(actor: Actor, ownerId: string | null): boolean {
    return actor.ownerId === null || actor.ownerId === ownerId;
  }
}
