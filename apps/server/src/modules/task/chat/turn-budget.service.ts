import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Idempotency, type Sql } from '../../platform';
import type { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { ChatRepository } from './chat.repository';
import { ChatUpdates } from './chat-update.policy';
import { TurnBudget } from './turn-budget.policy';
import type { OpenRequestRow, StuckRow } from './turn-budget.query';

// 요청 예산 지키기 (2026-12-08, TurnBudgetJob이 1분마다 부른다). 넘은 요청은 대화의 도는 일 · 기다리는 승인을 거두고 한 줄 남긴다.
// 카드는 따로 만들지 않는다: 일이 취소되면(task.task.changed) ChatResultService가 회차를 끝나지 못한 것으로 보고
// 지금까지 가장 나은 회차(ReviewLoop.best)로 카드를 만든다. 80%를 넘으면 한 번 알린다.
// 맡을 러너 없이 오래 기다리는 일은 취소하고 까닭을 남긴다 (위 작업이 깨어나 다른 방법을 고른다).
// 잠그는 순서: 대화 → 작업(위 → 아래) → 결재 (ChatService.cancelOpen과 같다)
@Injectable()
export class TurnBudgetService extends BaseService {
  private static readonly STOP = 'turn_budget_stop';
  private static readonly WARN = 'turn_budget_warn';

  /** 넘은 요청을 멈춘다. 요청마다 한 번 (같은 요청을 다시 불러도 같다) */
  async stop(actor: Actor, row: OpenRequestRow, over: string, now: Date): Promise<void> {
    actor.assertOwnerOrSystem();
    await this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await chats.lock(row.space_id, row.chat_id);
      const once = TurnBudgetService.once(tx, row, TurnBudgetService.STOP);
      if (await once.previous()) return;
      const tasks = new TaskRepository(tx);
      const open = await tasks.lockOpenInChat(row.space_id, row.chat_id);
      for (const task of open) {
        task.cancel(now);
        await tasks.save(task);
      }
      const approvals = new ApprovalRepository(tx);
      const pending: (Approval | null)[] = [];
      for (const task of open) pending.push(await approvals.lockPending(task.id));
      for (const approval of pending) {
        if (!approval) continue;
        approval.cancel();
        await approvals.save(approval);
      }
      chat.note(ChatUpdates.REVIEW, TurnBudget.stopLine(over), null, chat.partnerId, now);
      await chats.save(chat);
      await once.remember({ over });
    });
  }

  /** 예산의 WARN_PERCENT를 넘었다: 대화에 한 줄, 요청마다 한 번 */
  async warn(actor: Actor, row: OpenRequestRow, percent: number, now: Date): Promise<void> {
    actor.assertOwnerOrSystem();
    await this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await chats.lock(row.space_id, row.chat_id);
      const once = TurnBudgetService.once(tx, row, TurnBudgetService.WARN);
      if (await once.previous()) return;
      chat.note(ChatUpdates.REVIEW, TurnBudget.warnLine(percent), null, chat.partnerId, now);
      await chats.save(chat);
      await once.remember({ percent });
    });
  }

  /** 맡을 러너가 없는 일을 취소하고 까닭을 일 · 대화에 남긴다. 이미 끝났으면 건너뛴다 */
  async dropStuck(actor: Actor, rows: readonly StuckRow[], now: Date): Promise<void> {
    actor.assertOwnerOrSystem();
    for (const row of rows) {
      await this.transaction(async (tx) => {
        const tasks = new TaskRepository(tx);
        const chatId = await tasks.chatOf(row.id);
        const chats = new ChatRepository(tx);
        const chat = chatId ? await chats.lock(row.space_id, chatId) : null;
        const task = await tasks.lockQueued(row.id);
        if (!task) return;
        const line = TurnBudget.stuckLine(row.kind);
        task.cancel(now);
        task.log(Task.LOG_ERROR, line, 0, now);
        await tasks.save(task);
        if (!chat) return;
        chat.note(ChatUpdates.REVIEW, `${row.title}: ${line}`, task.id, chat.partnerId, now);
        await chats.save(chat);
      });
    }
  }

  /** 요청 하나(대화 + 첫 회차의 때)에 한 번 */
  private static once(tx: Sql, row: OpenRequestRow, action: string): Idempotency {
    const key = `${row.chat_id}:${row.since.toISOString()}:${action}`;
    return new Idempotency(tx, row.space_id, key, action);
  }
}
