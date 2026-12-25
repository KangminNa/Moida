import { TableRepository } from '../../platform';
import { TaskStates } from '../task/task-states.policy';
import { chatPauses } from '../task.schema';
import type { ChatPauseRow } from '../task.tables';
import { ChatPause } from './chat-pause';

// task.chat_pauses ↔ ChatPause. 잠그는 순서는 대화 → 멈춤 구간 → 작업
export class ChatPauseRepository extends TableRepository<ChatPauseRow, ChatPause> {
  protected readonly table = chatPauses;
  protected readonly noun = '멈춤';

  protected toEntity(row: ChatPauseRow): ChatPause {
    return ChatPause.restore(row);
  }

  /** 대화의 열린 구간 (없으면 null) */
  async lockOpen(spaceId: string, chatId: string): Promise<ChatPause | null> {
    const [row] = await this.sql<ChatPauseRow[]>`
      SELECT * FROM task.chat_pauses
      WHERE space_id = ${spaceId} AND chat_id = ${chatId} AND ended_at IS NULL
      FOR UPDATE`;
    return row ? this.toEntity(row) : null;
  }

  /** 멈춘 대화 · 사본이 아직 준비되지 않은 대화(O2)의 끝나지 않은 일 (빌려주지 않을 것). 그런 대화가 없으면 빈 목록.
   * 일을 빌릴 때마다 돈다: 이어 붙인 글의 LIKE는 인덱스를 못 써 범위로 찾는다 (tasks_request_prefix) */
  async heldTaskIds(spaceId: string): Promise<readonly string[]> {
    const rows = await this.sql<{ id: string }[]>`
      WITH RECURSIVE tree AS (
        SELECT t.id FROM task.tasks t
        JOIN task.chat_pauses p ON p.space_id = t.space_id AND p.ended_at IS NULL
          AND t.request_id ~>=~ ('chat:' || p.chat_id || ':')
          AND t.request_id ~<~ ('chat:' || p.chat_id || ';')
        WHERE p.space_id = ${spaceId}
        UNION
        SELECT t.id FROM task.tasks t
        JOIN task.chats c ON c.space_id = t.space_id AND c.workspace_id IS NOT NULL
          AND c.work_path IS NULL AND t.request_id ~>=~ ('chat:' || c.id || ':')
          AND t.request_id ~<~ ('chat:' || c.id || ';')
        WHERE c.space_id = ${spaceId}
        UNION ALL
        SELECT t.id FROM task.tasks t JOIN tree ON t.parent_id = tree.id
      )
      SELECT tree.id FROM tree JOIN task.tasks t ON t.id = tree.id
      WHERE t.status = ANY(${[...TaskStates.OPEN]}::text[])`;
    return rows.map((r) => r.id);
  }
}
