import { ChangeSignal, TableRepository } from '../../platform';
import { todoCards } from '../task.schema';
import type { TodoCardRow } from '../task.tables';
import { TodoCard } from './todo-card';

// task.todo_cards ↔ TodoCard
export class TodoCardRepository extends TableRepository<TodoCardRow, TodoCard> {
  protected readonly table = todoCards;
  protected readonly noun = '할 일 카드';
  /** 변경 신호의 주제 (id = 카드가 나온 대화) */
  private static readonly SIGNAL = 'task.todo.changed';

  protected toEntity(row: TodoCardRow): TodoCard {
    return TodoCard.restore(row);
  }

  /** 그 회차가 만든 카드들 (같은 카드를 두 번 만들지 않게) */
  ofTask(taskId: string): Promise<TodoCard[]> {
    return this.find({ task_id: taskId }, { order: ['id'] });
  }

  /** 그 대화의 끝나지 않은 카드 (최근 것부터 max장). 새것을 읽는 회차에 "이미 있는 카드"로 싣는다 */
  async live(chatId: string, max: number): Promise<TodoCard[]> {
    const rows = await this.sql<TodoCardRow[]>`
      SELECT * FROM task.todo_cards WHERE chat_id = ${chatId} AND state IN ('open', 'started')
      ORDER BY created_at DESC, id DESC LIMIT ${max}`;
    return rows.map((r) => TodoCard.restore(r));
  }

  /** 시작한 대화가 있고 휴지통에 있지 않은가 */
  async running(card: TodoCard): Promise<boolean> {
    if (card.startedChatId === null) return false;
    const [chat] = await this.sql`
      SELECT 1 FROM task.chats WHERE id = ${card.startedChatId} AND deleted_at IS NULL`;
    return chat !== undefined;
  }

  protected override async saveParts(card: TodoCard): Promise<void> {
    await ChangeSignal.send(this.sql, [
      new ChangeSignal(card.spaceId, TodoCardRepository.SIGNAL, card.chatId),
    ]);
  }
}
