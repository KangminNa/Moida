import type { Sql } from '../../platform';
import type { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import type { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { ChatPauseRepository } from './chat-pause.repository';

/**
 * 대화의 끝나지 않은 일 거두기 (2026-12-09, P1): 관리자의 멈춤 · 요청 예산 · 검토 루프의 고치기 · 바깥 요청이 같은 길로 간다.
 * 부르는 쪽의 트랜잭션에서 쓴다. 잠그는 순서는 대화(부르는 쪽) → 작업(위 → 아래) → 결재
 */
export class ChatWithdraw {
  constructor(private readonly tx: Sql) {}

  /**
   * 끝나지 않은 일을 취소하고 고른 승인을 거둔다. 취소한 일을 돌려준다.
   * approvals: 'pending' 취소한 일마다 기다리던 것 · 'uncarded' 카드에 싣지 않은 것 · 배열이면 부르는 쪽이 이미 잠근 것.
   * why: 사람이 멈추지 않았으면 그 까닭 (요청 예산 · Moda의 끝내기). 일의 error로 남아 대화의 답 자리 · 다음 회차의 기록에 보인다.
   * card면 결과 카드도 거둔다 (관리자의 멈춤만: 요청 예산은 카드를 남긴다, 2026-12-09 결정 A)
   */
  async openWork(
    spaceId: string,
    chatId: string,
    how: {
      readonly approvals: 'pending' | 'uncarded' | readonly Approval[];
      readonly card: boolean;
      readonly why?: string;
    },
    now: Date,
  ): Promise<readonly Task[]> {
    // 멈춘 구간이 열려 있으면 닫는다 (요청 시간이 지남 · 관리자의 끝내기 · Moda의 끝내기, 2026-12-09)
    const pauses = new ChatPauseRepository(this.tx);
    const pause = await pauses.lockOpen(spaceId, chatId);
    if (pause) {
      pause.end('stopped', now);
      await pauses.save(pause);
    }
    const tasks = new TaskRepository(this.tx);
    const open = await tasks.lockOpenInChat(spaceId, chatId);
    for (const task of open) {
      task.cancel(now, how.why ?? null);
      await tasks.save(task);
    }
    const approvals = new ApprovalRepository(this.tx);
    const picked: (Approval | null)[] = [];
    if (how.approvals === 'pending')
      for (const task of open) picked.push(await approvals.lockPending(task.id));
    else if (how.approvals === 'uncarded') picked.push(...(await approvals.lockUncarded(chatId)));
    else picked.push(...how.approvals);
    if (how.card) picked.push(await approvals.lockOpenCard(chatId));
    for (const approval of picked) {
      if (!approval) continue;
      approval.cancel();
      await approvals.save(approval);
    }
    return open;
  }
}
