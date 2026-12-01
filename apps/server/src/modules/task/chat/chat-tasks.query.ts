import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database } from '../../platform';
import { ChatRequest } from './chat-request.policy';

// 같은 대화의 일 (2026-12-01, platform Lookups 'chat-tasks'): blog가 "대화마다 글 하나"를 지키려고 묻는다.
// 묻는 id는 작업 하나, 답은 그 작업이 든 대화의 모든 일(회차 · 답 · 검토와 그 아래, 최근 14일) → 대화 id.
// 대화의 일이 아니면 빈 답. 그 작업을 쥔 작업 토큰(자기 일)이나 서버 · 관리자만 묻는다
@Injectable()
export class ChatTasksQuery extends BaseQuery {
  /** 한 번에 돌려주는 일의 수 */
  private static readonly MAX = 500;

  constructor(db: Database) {
    super(db);
  }

  async sameChat(actor: Actor, taskIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const own = actor.runTask();
    const out = new Map<string, string>();
    for (const taskId of taskIds) {
      if (!actor.canManage() && own !== taskId) continue;
      const [root] = await this.sql<{ chat_id: string | null; space_id: string }[]>`
        WITH RECURSIVE up AS (
          SELECT id, parent_id, 0 AS step FROM task.tasks WHERE id = ${taskId}
          UNION ALL
          SELECT t.id, t.parent_id, up.step + 1 FROM task.tasks t JOIN up ON t.id = up.parent_id
          WHERE up.step < 10
        )
        SELECT t.payload->'chat'->>'chatId' AS chat_id, t.space_id FROM task.tasks t
        WHERE t.id = (SELECT id FROM up ORDER BY step DESC LIMIT 1)`;
      const chatId = root?.chat_id ?? null;
      if (!root || chatId === null) continue;
      if (actor.spaceId !== null && actor.spaceId !== root.space_id) continue;
      const rows = await this.sql<{ id: string }[]>`
        WITH RECURSIVE tree AS (
          SELECT id FROM task.tasks
          WHERE space_id = ${root.space_id}
            AND request_id LIKE ${`${ChatRequest.TURN_PREFIX}${chatId}:%`}
            AND created_at > now() - interval '14 days'
          UNION ALL
          SELECT t.id FROM task.tasks t JOIN tree ON t.parent_id = tree.id
        )
        SELECT id FROM tree LIMIT ${ChatTasksQuery.MAX}`;
      for (const row of rows) out.set(row.id, chatId);
      out.set(taskId, chatId);
    }
    return out;
  }
}
