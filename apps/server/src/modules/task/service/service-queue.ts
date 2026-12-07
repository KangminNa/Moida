import type { Sql } from '../../platform';
import { ApprovalRepository } from '../approval/approval.repository';
import { Chat } from '../chat/chat';
import { ChatResult, type ChatTurnStateRow } from '../chat/chat-result.policy';
import { ChatTalk } from '../chat/chat-talk';
import type { PromptTemplates } from '../skill/prompt-templates';
import { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { AiPriceRepository } from '../usage/ai-price.repository';
import { RunCost } from '../usage/run-cost.policy';
import type { ServiceKey } from './service-key';
import { ServiceKeyRepository } from './service-key.repository';
import type { ServiceRun } from './service-run';
import { ServiceRunRepository } from './service-run.repository';

// 바깥 요청의 큐 (docs/바깥연결.md, 2026-12-07): 부르는 쪽의 트랜잭션에서 (ChatTalk과 같은 방식).
// 키마다 만든 차례로 concurrency개까지 요청 하나 = 대화 하나를 연다 (Moda 에이전트가 맡고, 검토 루프도 콘솔의 대화와 같다).
// 대화가 가라앉아 카드를 만들 차례가 되면 카드 대신 그 답으로 요청을 끝내고 다음 요청을 연다 (settle).
// 큐를 바꾸는 쪽은 먼저 키마다 잠근다 (ServiceRunRepository.lockQueue). 잠그는 순서: 대화 → 키 큐 → 요청 → 작업 → 결재
export class ServiceQueue {
  /** 바깥 요청이 연 대화의 요청 id 앞부분 (콘솔 · 기능 패키지 · 회원의 것과 겹치지 않는다) */
  static readonly PREFIX = 'svc:';
  static readonly SPENT = '이번 달 예산을 다 썼어요';
  static readonly REVOKED = '키를 끊었어요';
  static readonly NEEDS_APPROVAL = '관리자 승인이 필요한 일이라 하지 않았어요';

  constructor(private readonly tx: Sql) {}

  /** 키의 빈자리만큼 기다리는 요청을 연다. 하루 지난 요청은 expired, 예산을 다 썼으면 failed (도는 요청은 끝까지 간다) */
  async pump(key: ServiceKey, prompts: PromptTemplates, now: Date): Promise<void> {
    const runs = new ServiceRunRepository(this.tx);
    await runs.lockQueue(key.id);
    const open = await runs.lockOpen(key.id);
    let running = open.filter((r) => r.status === 'running').length;
    let spent: number | null = null;
    for (const run of open) {
      if (run.status !== 'queued') continue;
      if (run.overdue(now)) run.expire(now);
      else if (running >= key.concurrency) break;
      else {
        spent ??= await this.spent(key.spaceId, key.id, ServiceQueue.monthOf(now));
        if (spent >= key.budget) run.fail(ServiceQueue.SPENT, null, now);
        else {
          const message = ServiceQueue.message(run, prompts);
          const chat = Chat.open(key.spaceId, `${ServiceQueue.PREFIX}${run.id}`, message, now, {
            project_id: key.projectId,
            service_key_id: key.id,
          });
          await new ChatTalk(this.tx).open(chat, now);
          run.start(chat.id, now);
          running += 1;
        }
      }
      await runs.save(run);
    }
  }

  /**
   * 바깥 요청의 대화가 카드를 만들 차례에 (ChatResultService): 카드 대신 그 회차의 답으로 요청을 끝내고 다음 요청을 연다.
   * 실패한 회차면 failed. 승인을 기다리는 동작 · 남은 일은 거둔다 (바깥 요청은 관리자의 승인을 받지 않는다).
   * 바깥 요청의 대화가 아니면 false (부르는 쪽이 카드를 만든다)
   */
  async settle(
    chat: Chat,
    turn: Pick<ChatTurnStateRow, 'status' | 'result'>,
    prompts: PromptTemplates,
    now: Date,
  ): Promise<boolean> {
    const runs = new ServiceRunRepository(this.tx);
    const run = await runs.lockRunningByChat(chat.spaceId, chat.id);
    if (run === null) return false;
    const keys = new ServiceKeyRepository(this.tx);
    const key = await keys.load(chat.spaceId, run.keyId);
    await this.withdraw(chat.spaceId, chat.id, now);
    const cost = await this.spent(chat.spaceId, key.id, new Date(0), chat.id);
    const text = ChatResult.textOf(turn.result);
    if (turn.status === Task.DONE) run.finish(text, cost, now);
    else if (turn.status === Task.WAITING) run.fail(ServiceQueue.NEEDS_APPROVAL, cost, now);
    else run.fail(text.slice(0, 300) || '회차가 끝나지 못했어요', cost, now);
    await runs.save(run);
    await this.pump(key, prompts, now);
    return true;
  }

  /** 도는 요청 하나를 거둔다 (바깥 서비스의 취소 · 키 끊기): 그 대화의 남은 일 · 승인도 함께 */
  async cancel(run: ServiceRun, now: Date): Promise<void> {
    if (run.chatId !== null && run.status === 'running')
      await this.withdraw(run.spaceId, run.chatId, now);
    run.cancel(now);
    await new ServiceRunRepository(this.tx).save(run);
  }

  /** 키(chatId를 주면 그 대화)가 since 뒤에 쓴 돈 (USD micros, 가격을 모르는 실행은 0으로) */
  async spent(spaceId: string, keyId: string, since: Date, chatId: string | null = null) {
    const rows = await new ServiceRunRepository(this.tx).costSince(keyId, since, chatId);
    if (rows.length === 0) return 0;
    const total = RunCost.total(rows, await new AiPriceRepository(this.tx).rowsOf(spaceId));
    return total.apiKeyMicros + total.subscriptionMicros;
  }

  /** 이번 달(UTC)의 처음 */
  static monthOf(now: Date): Date {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  }

  /** 대화의 남은 일과 카드에 싣지 않은 승인을 거둔다 */
  private async withdraw(spaceId: string, chatId: string, now: Date): Promise<void> {
    const tasks = new TaskRepository(this.tx);
    for (const task of await tasks.lockOpenInChat(spaceId, chatId)) {
      task.cancel(now);
      await tasks.save(task);
    }
    const approvals = new ApprovalRepository(this.tx);
    for (const action of await approvals.lockUncarded(chatId)) {
      action.cancel();
      await approvals.save(action);
    }
  }

  /** 첫 메시지: 지시와 함께 보낸 자료 · 답의 모양 (틀 service-request) */
  private static message(run: ServiceRun, prompts: PromptTemplates): string {
    const input = run.input === null ? null : JSON.stringify(run.input, null, 2);
    return prompts.fill('service-request', {
      instruction: run.instruction,
      input,
      json: run.format === 'json' ? 'json' : null,
    });
  }
}
