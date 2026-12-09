import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentActor,
  BaseService,
  Idempotency,
  RuleViolation,
  type Sql,
} from '../../platform';
import type { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import type { TurnStopInput } from '../decision/decision.input';
import type { DecisionView } from '../decision/decision.view';
import { DecisionLog } from '../decision/decision-log';
import { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { ChatRepository } from './chat.repository';
import { ChatUpdates } from './chat-update.policy';
import { ChatWithdraw } from './chat-withdraw';
import { TurnBudget } from './turn-budget.policy';
import type { OpenRequestRow, StuckRow } from './turn-budget.query';

// 요청 예산 지키기 (2026-12-08, TurnBudgetJob이 1분마다 부른다). 넘은 요청은 대화의 도는 일 · 기다리는 승인을 거두고 한 줄 남긴다.
// 카드는 따로 만들지 않는다: 일이 취소되면(task.task.changed) ChatResultService가 회차를 끝나지 못한 것으로 보고
// 지금까지 가장 나은 회차(ReviewLoop.best)로 카드를 만든다. 80%를 넘으면 한 번 알린다.
// 맡을 러너 없이 오래 기다리는 일은 취소하고 까닭을 남긴다 (위 작업이 깨어나 다른 방법을 고른다).
// 거두기는 ChatWithdraw (결과 카드는 남긴다: 2026-12-09 결정 A). 잠그는 순서: 대화 → 작업(위 → 아래) → 결재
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
      const how = { approvals: 'pending', card: false } as const;
      await new ChatWithdraw(tx).openWork(row.space_id, row.chat_id, how, now);
      chat.note(ChatUpdates.REVIEW, TurnBudget.stopLine(over), null, chat.partnerId, now);
      await chats.save(chat);
      await once.remember({ over });
    });
  }

  /**
   * Moda가 요청을 지금 끝낸다 (MCP turn_stop, 2026-12-09 사용자 "Moda가 때되면 막고"): 대화의 맨 위 일(회차를 맡은 Moda)만.
   * 예산이 넘었을 때처럼 도는 일 · 기다리는 승인을 거두고(카드는 ChatResultService가 가장 나은 회차로) 판단(stop)을 남긴다
   */
  async stopByModa(actor: Actor, req: TurnStopInput): Promise<DecisionView> {
    const agent = AgentActor.require(actor);
    const { spaceId, taskId, agentId } = agent;
    const now = new Date();
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const chatId = await tasks.chatOf(taskId);
      if (chatId === null || (await tasks.parentOf(taskId)) !== null)
        throw new RuleViolation(
          '요청을 끝내는 것은 대화의 회차를 맡은 Moda 에이전트만 해요',
        ).because('lead_only');
      const chats = new ChatRepository(tx);
      const chat = await chats.lock(spaceId, chatId);
      const how = { approvals: 'pending', card: false } as const;
      await new ChatWithdraw(tx).openWork(spaceId, chatId, how, now);
      chat.note(ChatUpdates.REVIEW, `Moda가 요청을 끝냈어요: ${req.reason}`, taskId, agentId, now);
      await chats.save(chat);
      const at = { spaceId, chatId, taskId, agentId };
      const what = { reason: req.reason };
      return (await new DecisionLog(tx).record(at, 'stop', req.code, what, now)).view();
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
