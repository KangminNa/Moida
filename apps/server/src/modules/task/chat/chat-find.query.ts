import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, type FindHit, type FindInput, FindQuery } from '../../platform';

// 찾기의 대화 몫 (2026-12-12): 휴지통에 없는 대화의 제목 · 관리자의 말(회차의 지시) · 돌아간 말(소식).
// 바깥 요청의 대화는 빠진다 (관리자의 대화가 아니다). platform FindQuery에 종류 chat으로 등록한다
@Injectable()
export class ChatFindQuery extends BaseQuery {
  static readonly KIND = 'chat';

  async found(actor: Actor, input: FindInput): Promise<FindHit[]> {
    const spaceId = FindQuery.spaceOf(actor);
    const rows = await this.sql<
      {
        id: string;
        title: string;
        updated_at: Date;
        place: string | null;
        snippet: string | null;
      }[]
    >`
      SELECT c.id, c.title, c.updated_at, p.name AS place, m.text AS snippet
        FROM task.chats c
        LEFT JOIN task.projects p ON p.id = c.project_id
        LEFT JOIN LATERAL (
          SELECT ${this.foundAround('said.text', input)} AS text FROM (
            SELECT u.text, u.created_at FROM task.chat_updates u
             WHERE u.chat_id = c.id AND ${this.foundIn('u.text', input)}
            UNION ALL
            SELECT t.instruction, t.created_at FROM task.tasks t
             WHERE t.space_id = ${spaceId} AND t.request_id LIKE 'chat:' || c.id || ':%'
               AND ${this.foundIn('t.instruction', input)}
          ) said ORDER BY said.created_at DESC LIMIT 1
        ) m ON true
       WHERE c.space_id = ${spaceId} AND c.deleted_at IS NULL AND c.service_key_id IS NULL
         AND (${this.foundIn('c.title', input)} OR m.text IS NOT NULL)
       ORDER BY c.updated_at DESC, c.id DESC LIMIT ${input.perKind}`;
    return rows.map((r) => ({
      kind: ChatFindQuery.KIND,
      id: r.id,
      title: r.title,
      snippet: r.snippet,
      at: r.updated_at,
      href: `/admin/chats/${r.id}`,
      place: r.place,
    }));
  }
}
