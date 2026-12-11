import type { Sql } from '../../platform';
import { TaskRepository } from '../task/task.repository';
import { ApprovalRepository } from './approval.repository';

/**
 * 닫힌 대상의 기다리는 결재를 거둔다 (플러그인 API 0.21, 2026-11-30, ChatTalk과 같은 방식: 부르는 쪽의 트랜잭션에서).
 * 기능 패키지가 스스로 닫은 대상(붙잡은 클릭 · 파일 칸 …)을 가리키는 결재가 승인 카드에 남아, 나중에 승인하면
 * "승인한 클릭이 아니에요"가 뜨던 것. 취소뿐이다: 작업은 건드리지 않고(이미 끝났거나 다시 붙잡은 일), 무엇도 실행하지 않는다.
 * 취소는 task.approval.cancelled를 남긴다 (알림 읽음 · 카드 다시 보기는 늘 하던 길로)
 */
export class ApprovalWithdraw {
  constructor(private readonly tx: Sql) {}

  /**
   * 공간에서 그 대상을 가리키는 기다리는 결재를 모두 취소한다. 거둔 수 (없으면 0, 두 번 불러도 같다).
   * handedOver(동작 이름)를 주면 그 동작의 결재를 기다리던 작업은 끝(done)으로 닫는다 (2026-12-10, 플러그인 API 0.37):
   * 대상을 다른 작업이 넘겨받아(code-github의 PR 이어서 고치기) 기다릴 것이 없어진 작업이 대기에 남아 저장소를 쥐지 않게
   */
  async withdraw(
    spaceId: string,
    targetKind: string,
    targetId: string,
    handedOver: string | null = null,
  ): Promise<number> {
    const approvals = new ApprovalRepository(this.tx);
    let ended = 0;
    if (handedOver !== null) {
      // 잠그는 순서 작업 → 결재 (sendBack과 같다)
      const tasks = new TaskRepository(this.tx);
      const now = new Date();
      for (const seen of await approvals.pendingOn(spaceId, targetKind, targetId, handedOver)) {
        if (!seen.taskId) continue;
        const task = await tasks.lockById(seen.taskId);
        const pending = await approvals.lockPending(seen.taskId);
        if (!task || pending?.id !== seen.id) continue;
        pending.cancel();
        task.resume();
        task.concludeExecution(true, null, now);
        await approvals.save(pending);
        await tasks.save(task);
        ended += 1;
      }
    }
    const pending = await approvals.lockPendingOn(spaceId, targetKind, targetId);
    for (const approval of pending) {
      approval.cancel();
      await approvals.save(approval);
    }
    return ended + pending.length;
  }

  /**
   * 기능 패키지의 판단으로 그 대상 · 동작의 기다리는 결재를 돌려보낸다 (플러그인 API 0.31, K3b-2 PR 검토의 fix):
   * 결재는 수정 요청(agent_decided)으로 닫히고 작업은 고칠 말을 받아 다시 대기열로 (같은 일 · 같은 브랜치).
   * 잠그는 순서 작업 → 결재: 잠그지 않고 찾은 뒤 작업부터 잠그고, 그 작업이 아직 그 결재를 기다리면 돌려보낸다. 돌려보낸 수
   */
  async sendBack(
    spaceId: string,
    targetKind: string,
    targetId: string,
    action: string,
    deciderId: string,
    note: string,
  ): Promise<number> {
    const approvals = new ApprovalRepository(this.tx);
    const tasks = new TaskRepository(this.tx);
    const now = new Date();
    let sent = 0;
    for (const seen of await approvals.pendingOn(spaceId, targetKind, targetId, action)) {
      if (!seen.taskId) continue;
      const task = await tasks.lockById(seen.taskId);
      const pending = await approvals.lockPending(seen.taskId);
      if (!task || pending?.id !== seen.id) continue;
      pending.sendBackBy(deciderId, note, now);
      pending.applyTo(task, now);
      await tasks.save(task);
      await approvals.save(pending);
      sent += 1;
    }
    return sent;
  }
}
