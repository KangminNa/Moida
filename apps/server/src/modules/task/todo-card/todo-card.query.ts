import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { ChatRequest } from '../chat/chat-request.policy';
import { Task } from '../task/task';
import type { TodoCardsInput } from './todo-card.input';
import { type TodoCardLine, TodoCardListView } from './todo-card.view';

// 할 일 카드 읽기 (2026-12-27, docs/허브.md 8q장). 대화처럼 팀 전체가 본다. 휴지통에 있는 대화의 카드는 뺀다
@Injectable()
export class TodoCardQuery extends BaseQuery {
  private static readonly MAX = 100;

  /** 한 대화의 카드(거기서 나온 것 · 그 대화를 연 것) 전부, 대화를 주지 않으면 끝나지 않은 카드 전부. 최근 것부터 */
  async list(actor: Actor, { chatId }: TodoCardsInput): Promise<TodoCardListView> {
    actor.assertPerson();
    const spaceId = actor.requireSpace();
    const sql = this.sql;
    // 시작한 대화를 휴지통으로 보냈으면 다시 시작할 수 있다. 돌거나 줄을 선 동안이 하는 중, 끝났거나 사람을 기다리면 확인할 것
    const rows = await sql<TodoCardLine[]>`
      SELECT t.*, c.owner_id,
        CASE WHEN t.state = 'dropped' THEN 'dropped' WHEN t.state = 'done' THEN 'done'
          WHEN t.state = 'open' OR began.deleted_at IS NOT NULL THEN 'ready'
          WHEN last.status = ANY(${[Task.QUEUED, Task.RUNNING]}::text[]) THEN 'doing'
          WHEN last.status = ${Task.WAITING}
            AND coalesce(last.wait_reason, '') NOT IN (${Task.WAIT_APPROVAL}, 'pick') THEN 'doing'
          ELSE 'check' END AS stage
      FROM task.todo_cards t
      JOIN task.chats c ON c.id = t.chat_id
      LEFT JOIN task.chats began ON began.id = t.started_chat_id
      LEFT JOIN task.tasks last ON last.space_id = began.space_id
        AND last.request_id = ${ChatRequest.TURN_PREFIX} || began.id || ':' || began.turns
      WHERE t.space_id = ${spaceId}
        ${
          chatId === null
            ? sql`AND t.state IN ('open', 'started') AND c.deleted_at IS NULL`
            : sql`AND (t.chat_id = ${chatId} OR t.started_chat_id = ${chatId})`
        }
      ORDER BY t.created_at DESC, t.id DESC LIMIT ${TodoCardQuery.MAX}`;
    return new TodoCardListView(rows);
  }
}
