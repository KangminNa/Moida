import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, HubDevices, type Sql } from '../../platform';
import { ChatRequest } from '../chat/chat-request.policy';
import { Task } from '../task/task';
import type { TodoCardsInput } from './todo-card.input';
import { type TodoCardLine, TodoCardListView, TodoCardsOfAppView } from './todo-card.view';

// 할 일 카드 읽기 (2026-12-27, docs/허브.md 8q장). 대화처럼 팀 전체가 본다. 휴지통에 있는 대화의 카드는 뺀다
@Injectable()
export class TodoCardQuery extends BaseQuery {
  private static readonly MAX = 100;

  constructor(
    db: Database,
    private readonly hubDevices: HubDevices,
  ) {
    super(db);
  }

  /** 한 대화의 카드(거기서 나온 것 · 그 대화를 연 것) 전부, 대화를 주지 않으면 끝나지 않은 카드 전부. 최근 것부터 */
  async list(actor: Actor, { chatId }: TodoCardsInput): Promise<TodoCardListView> {
    actor.assertPerson();
    const { sql } = this;
    return new TodoCardListView(
      await this.lines(
        actor,
        chatId === null
          ? sql`AND t.state IN ('open', 'started') AND c.deleted_at IS NULL`
          : sql`AND (t.chat_id = ${chatId} OR t.started_chat_id = ${chatId})`,
      ),
    );
  }

  /** Moida 앱이 보일 카드: 그 컴퓨터에서 할 일 가운데 그 앱을 연결한 사람의 것만, 끝나지 않은 것 (3b) */
  async ofApp(actor: Actor): Promise<TodoCardsOfAppView> {
    actor.assertCan(Actor.HUB);
    const hubId = await this.hubDevices.hubOf(actor);
    if (hubId === null) return new TodoCardsOfAppView([]);
    return new TodoCardsOfAppView(
      await this.lines(
        actor,
        this.sql`AND t.state IN ('open', 'started') AND c.deleted_at IS NULL
          AND t.hub_id = ${hubId} AND c.owner_id IS NOT DISTINCT FROM ${actor.ownerId}`,
      ),
    );
  }

  private lines(actor: Actor, only: ReturnType<Sql>): Promise<TodoCardLine[]> {
    const spaceId = actor.requireSpace();
    const { sql } = this;
    // 시작한 대화를 휴지통으로 보냈으면 다시 시작할 수 있다. 돌거나 줄을 선 동안이 하는 중, 끝났거나 사람을 기다리면 확인할 것
    return sql<TodoCardLine[]>`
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
        ${only}
      ORDER BY t.created_at DESC, t.id DESC LIMIT ${TodoCardQuery.MAX}`;
  }
}
