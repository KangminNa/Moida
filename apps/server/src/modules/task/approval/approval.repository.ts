import { TableRepository } from '../../platform';
import { approvals } from '../task.schema';
import type { ApprovalRow } from '../task.tables';
import { Approval } from './approval';

// task.approvals ↔ Approval. 불러오기와 저장은 기반이 하고, 여기에는 찾는 SQL만 있다.
export class ApprovalRepository extends TableRepository<ApprovalRow, Approval> {
  protected readonly table = approvals;
  protected readonly noun = '승인 요청';

  protected toEntity(row: ApprovalRow): Approval {
    return Approval.restore(row);
  }

  /** 있을 수도 없을 수도 있을 때 (다른 모듈의 이벤트가 가리킨 결재) */
  async findIn(spaceId: string, id: string): Promise<Approval | null> {
    return this.maybeOne(await this.select(spaceId, id, false));
  }

  /** 대상이 기다리는 결재를 잠근다 (작업에 묶이지 않는 결재: 목표 실행) */
  async lockPendingFor(targetKind: string, targetId: string): Promise<Approval | null> {
    return this.findOne(
      { target_kind: targetKind, target_id: targetId, status: Approval.PENDING },
      { lock: true },
    );
  }

  /** 공간에서 그 대상을 가리키는 기다리는 결재를 모두 잠근다 (기능 패키지가 대상을 닫을 때 거두기, 2026-11-30) */
  lockPendingOn(spaceId: string, targetKind: string, targetId: string): Promise<Approval[]> {
    return this.find(
      { space_id: spaceId, target_kind: targetKind, target_id: targetId, status: Approval.PENDING },
      { lock: true, order: ['id'] },
    );
  }

  /** 공간에서 그 대상 · 동작의 기다리는 결재 (잠그지 않음: 잠그는 순서 작업 → 결재를 지키려고 작업부터 잠근 뒤 다시 본다, K3b-2) */
  pendingOn(
    spaceId: string,
    targetKind: string,
    targetId: string,
    action: string,
  ): Promise<Approval[]> {
    return this.find(
      {
        space_id: spaceId,
        target_kind: targetKind,
        target_id: targetId,
        action,
        status: Approval.PENDING,
      },
      { order: ['id'] },
    );
  }

  /** 작업이 기다리는 결재를 잠근다 (작업 하나에 하나뿐이다) */
  async lockPending(taskId: string): Promise<Approval | null> {
    return this.findOne({ task_id: taskId, status: Approval.PENDING }, { lock: true });
  }

  /** 작업이 올려 승인받은 설정 바꾸기 중 이어서 하기로 한 마지막 것 (O-2, 승인 뒤 이어서). 없으면 null */
  async continuedBy(taskId: string): Promise<Approval | null> {
    const approved = await this.find(
      { task_id: taskId, action: Approval.SETTING_CHANGE, status: Approval.APPROVED },
      { order: ['id desc'] },
    );
    return approved.find((a) => a.continues) ?? null;
  }

  /** 대화의 기다리는 결과 카드 (대화마다 하나) */
  lockOpenCard(chatId: string): Promise<Approval | null> {
    return this.findOne(
      { action: Approval.CARD, target_id: chatId, status: Approval.PENDING },
      { lock: true },
    );
  }

  /**
   * 이 회차가 실린 결과 카드를 관리자가 이미 정했는가 (O-3). 정한 뒤 회차가 끝나도(카드에서 승인한 결재를 기다리던 회차)
   * 실을 것이 0이라 받을 것이 빠져 보이므로 다시 맡기지 않는다
   */
  async cardDecided(chatId: string, turn: number): Promise<boolean> {
    const [row] = await this.sql`
      SELECT 1 FROM task.approvals
      WHERE action = ${Approval.CARD} AND target_id = ${chatId} AND target_version = ${turn}
        AND status <> ${Approval.PENDING}
      LIMIT 1`;
    return row !== undefined;
  }

  /** 대화의 일에서 올라와 아직 카드에 실리지 않은 결재 (기다리는 것만, id 순서로 잠근다) */
  lockUncarded(chatId: string): Promise<readonly Approval[]> {
    return this.find(
      { chat_id: chatId, status: Approval.PENDING, card_id: null },
      { order: ['id'], lock: true },
    );
  }

  /** 카드에 실린 기다리는 결재 (읽기만: 작업을 먼저 잠근 뒤 lock으로 다시 잠근다) */
  inCard(cardId: string): Promise<readonly Approval[]> {
    return this.find({ card_id: cardId, status: Approval.PENDING }, { order: ['id'] });
  }

  /** 이 에이전트의 한도 올리기를 Moda가 정한 수 (since 뒤로, ModaApprove.RAISES_PER_MONTH) */
  async modaRaisesSince(spaceId: string, agentId: string, since: Date): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM task.approvals
      WHERE space_id = ${spaceId} AND action = ${Approval.RAISE_LIMIT} AND target_id = ${agentId}
        AND status = ${Approval.APPROVED} AND agent_decided AND decided_at >= ${since}`;
    return row?.n ?? 0;
  }
}
