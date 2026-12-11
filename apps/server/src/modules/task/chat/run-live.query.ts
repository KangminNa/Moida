import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, Forbidden, NotFound } from '../../platform';
import { Task } from '../task/task';
import { tasks } from '../task.schema';
import type { AgentRow, TaskRow } from '../task.tables';
import type { ChatIdInput } from './chat.input';
import { ChatLiveStream } from './chat-live-stream';
import { RunLiveBoard } from './run-live-board';

/** 실시간 보기가 놓일 자리: 일의 공간 · 에이전트(그 이름)와 맨 위 일의 대화 */
export type RunLivePlace = Pick<TaskRow, 'space_id' | 'agent_id'> &
  Pick<AgentRow, 'name'> & { chat_id: string };

// 실시간 보기의 읽기 (2026-12-10). 러너는 임대를 쥔 일만 보내고, 관리자는 자기 공간의 대화만 연다.
@Injectable()
export class RunLiveQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly board: RunLiveBoard,
  ) {
    super(db);
  }

  /** 관리자가 대화의 실시간 보기를 연다 (읽기만). 다른 공간 · 휴지통 · 바깥 요청의 대화는 404 */
  async stream(actor: Actor, input: ChatIdInput): Promise<ChatLiveStream> {
    await this.assertChat(actor, input.id);
    return new ChatLiveStream(this.board, actor.spaceId ?? '', input.id);
  }

  /**
   * run_live를 받을 일: 임대를 쥔 러너만(진행 보고와 같다). 대화의 일이 아니면(맨 위 일에 대화가 없음) null.
   * 대화는 위 일을 따라 맨 위까지 올라가 그 일의 payload.chat.chatId다 (TaskRepository.chatOf와 같은 길)
   */
  async place(actor: Actor, taskId: string): Promise<RunLivePlace | null> {
    actor.assertCan(Actor.RUN);
    if (!actor.id || !actor.spaceId) throw new Forbidden(Actor.RUN);
    const row = await this.row(tasks, { space_id: actor.spaceId, id: taskId });
    if (!row) throw new NotFound('작업을 찾을 수 없어요');
    Task.restore(row).assertHeldBy(actor.id, new Date());
    const [found] = await this.sql<{ chat_id: string | null; name: string | null }[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, 0 AS step FROM task.tasks WHERE id = ${taskId}
        UNION ALL
        SELECT t.id, t.parent_id, up.step + 1 FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      )
      SELECT
        (SELECT root.payload->'chat'->>'chatId' FROM task.tasks root
          WHERE root.id = (SELECT id FROM up ORDER BY step DESC LIMIT 1)) AS chat_id,
        (SELECT a.name FROM task.agents a WHERE a.id = ${row.agent_id}) AS name`;
    if (!found?.chat_id) return null;
    return {
      space_id: row.space_id,
      agent_id: row.agent_id,
      name: found.name ?? '',
      chat_id: found.chat_id,
    };
  }

  /** 관리자가 여는 대화: 자기 공간 · 휴지통 밖 · 바깥 요청의 대화가 아닌 것. 아니면 404 */
  private async assertChat(actor: Actor, chatId: string): Promise<void> {
    actor.assertOwner();
    const [row] = await this.sql`
      SELECT 1 FROM task.chats
      WHERE id = ${chatId} AND space_id = ${actor.spaceId}
        AND deleted_at IS NULL AND service_key_id IS NULL`;
    if (!row) throw new NotFound('대화를 찾을 수 없어요');
  }
}
