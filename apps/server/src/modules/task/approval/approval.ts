import { BaseEntity, DomainEvent, RuleViolation, SettingKinds, TableEntity } from '../../platform';
import type { Agent } from '../agent/agent';
import { HookAsk } from '../hook/hook-ask.policy';
import { Task } from '../task/task';
import type { ApprovalNew, ApprovalRow, ApprovalStatus } from '../task.tables';
import { ApprovalProposedView, ApprovalRequestedView, ApprovalView } from './approval.view';
import { ApprovalBrief } from './approval-brief.policy';
import { ApprovalForbidden } from './approval-forbidden.policy';
import { ApprovalOutcome } from './approval-outcome.policy';
import { DecisionAsk } from './decision-ask.policy';
import { HelpWait } from './help-wait.policy';
import { ModaApprove } from './moda-approve.policy';

// 결재 하나. 위험한 동작을 대상·판 번호와 함께 저장만 하고, 주인이 승인한 뒤에 다른 모듈이 실행한다.
//   pending → approved · rejected · revision_requested · cancelled
// 상태는 아래 메서드로만 바꾼다. 결정은 한 번뿐이다.
// 결과 결재 (2차 2단계): 대화의 일에서 올라온 결재는 도중에 따로 정하지 않고(chat_id) 결과 카드(동작 task.chat.result,
// 대상 chat)에 실려(card_id) 카드에서 한꺼번에 정한다. 사람이 바로 해야 하는 동작(IMMEDIATE)은 싣지 않는다
export class Approval extends TableEntity<ApprovalRow, ApprovalNew> {
  static readonly PENDING = 'pending';
  static readonly APPROVED = 'approved';
  static readonly REJECTED = 'rejected';
  static readonly REVISION_REQUESTED = 'revision_requested';
  static readonly CANCELLED = 'cancelled';
  static readonly APPROVE = 'approve';
  static readonly REVISE = 'revise';
  static readonly REJECT = 'reject';
  static readonly DECISIONS: readonly string[] = [
    Approval.APPROVE,
    Approval.REVISE,
    Approval.REJECT,
  ];
  /** 서버가 올리는 동작: 에이전트가 한 달 한도를 넘겼다 */
  static readonly RAISE_LIMIT = 'task.agent.raise_limit';
  /** 서버가 올리는 동작: 목표 실행의 중간 결재 (승인하면 다음 회차) · 최종 결재 (승인하면 완료) */
  /** 서버가 올리는 동작: 대화 한 회차의 결과 카드 (대상은 대화, 판은 회차) */
  static readonly CARD = 'task.chat.result';
  static readonly CHAT = 'chat';
  /** 설정 바꾸기 (2026-11-15 C · D): 바뀔 값은 payload에 (propose_setting이 미리 적용해 보고 올린다). 이름은 platform이 갖는다 */
  static readonly SETTING_CHANGE = SettingKinds.ACTION;
  /** 대화의 일이어도 카드에 싣지 않고 바로 알리는 동작: 사람이 해야 일이 이어진다 (한도 · 사이트 로그인 · 사이트 허용 출처) */
  static readonly IMMEDIATE: readonly string[] = [
    Approval.RAISE_LIMIT,
    'browser.site.login',
    'browser.site.origins',
    HelpWait.ACTION,
  ];
  /**
   * 에이전트가 올린다. 작업은 결재를 기다린다. 요청자·작업은 작업 토큰에서 나온다.
   * chatId: 작업이 대화의 일이면 그 대화 (결과 카드에 실린다. IMMEDIATE 동작은 빼고)
   */
  static request(
    task: Task,
    agent: Agent,
    fields: Pick<ApprovalRow, 'action' | 'target_kind' | 'target_id' | 'target_version' | 'note'>,
    now: Date,
    chatId: string | null = null,
    payload: Readonly<Record<string, unknown>> | null = null,
  ): Approval {
    const { action, note } = fields;
    if (action === Approval.SETTING_CHANGE && payload === null)
      throw new RuleViolation(
        '설정 바꾸기는 propose_setting으로 올려요 (바뀔 값을 서버가 미리 해 봐요)',
      );
    ApprovalForbidden.assert(action);
    agent.assertMayRequest(action, task);
    const approval = Approval.open(
      {
        ...fields,
        space_id: task.spaceId,
        task_id: task.id,
        agent_id: agent.id,
        note: ApprovalForbidden.note(note),
        // Moda가 정하는 승인(ModaApprove)도 카드에 싣지 않는다: 서버가 바로 정한다
        chat_id:
          Approval.IMMEDIATE.includes(action) || ModaApprove.silent(action, payload)
            ? null
            : chatId,
        payload,
      },
      now,
    );
    task.waitFor(now);
    if (action === HelpWait.ACTION) approval.expireAt(HelpWait.until(now));
    // 주인이 결정하며 남기는 말이 note를 덮으므로, 에이전트의 말은 실행 기록에 남긴다 (원칙 2)
    task.log(Task.LOG_WRITE, `승인 요청: ${action}${note ? ` (${note})` : ''}`, 0, now);
    return approval;
  }

  /** 에이전트가 한 달 한도를 넘겼다. 작업에 묶이지 않는 결재라 대상은 에이전트 자신이다 */
  static raiseLimit(agent: Agent, usedThisMonth: number, now: Date): Approval {
    return Approval.open(
      {
        space_id: agent.spaceId,
        task_id: null,
        agent_id: agent.id,
        action: Approval.RAISE_LIMIT,
        target_kind: 'agent',
        target_id: agent.id,
        target_version: agent.version,
        note: `이번 달 ${usedThisMonth} 토큰 사용, 한도 ${agent.monthlyLimit}`,
      },
      now,
    );
  }

  /** 대화 한 회차의 결과 카드 (서버가 올린다). 작업에 묶이지 않고, 실린 결재 · 결과물은 card_id로 가리킨다 */
  static forChat(space: string, chat: string, agent: string, turn: number, now: Date): Approval {
    return Approval.open(
      {
        space_id: space,
        task_id: null,
        agent_id: agent,
        action: Approval.CARD,
        target_kind: Approval.CHAT,
        target_id: chat,
        target_version: turn,
        note: null,
      },
      now,
    );
  }

  static restore(row: ApprovalRow): Approval {
    return new Approval(row);
  }

  /** 아직 아무도 정하지 않은 결재. 요청 이벤트를 함께 남긴다 (알림 · 결과 카드가 받는다). 앱의 결재는 AppApproval이 연다 */
  static open(fields: Omit<ApprovalNew, 'id'>, now: Date): Approval {
    const approval = new Approval(
      {
        ...fields,
        id: BaseEntity.newId(),
        status: Approval.PENDING,
        decided_by: null,
        created_at: now,
      },
      true,
    );
    approval.announce('task.approval.requested');
    return approval;
  }

  /** 결과 카드면 실린 마지막 회차 (forChat · grew) */
  get targetVersion(): number {
    return this.row.target_version;
  }

  get taskId(): string | null {
    return this.row.task_id;
  }

  /** 대화의 일에서 올라온 결재면 그 대화 (O-3: 대화에서 올린 자동화가 그 대화에 묶인다) */
  get chatId(): string | null {
    return this.row.chat_id;
  }

  get targetId(): string {
    return this.row.target_id;
  }

  get targetKind(): string {
    return this.row.target_kind;
  }

  get action(): string {
    return this.row.action;
  }

  get status(): string {
    return this.row.status;
  }

  /** 주인이 정하며 남긴 말 (고쳐 달라면 고칠 내용) */
  get note(): string | null {
    return this.row.note;
  }

  /** 올린 에이전트 (결과 카드는 대화의 대표) */
  get agentId(): string | null {
    return this.row.agent_id;
  }

  get isCard(): boolean {
    return this.row.action === Approval.CARD;
  }

  /** 대화의 일에서 올라와 결과 카드에서 정할 결재 */
  get bundled(): boolean {
    return this.row.chat_id !== null;
  }

  /** 이 결재를 카드에 싣는다 (기다리는 것만, 한 번만) */
  bundleInto(card: Approval): void {
    if (!this.bundled || !card.isCard) throw new RuleViolation('카드에 실을 승인 요청이 아니에요');
    this.assertPending();
    if (this.row.card_id !== null) throw new RuleViolation('이미 카드에 실린 승인 요청이에요');
    this.put('card_id', card.id);
  }

  /**
   * 카드에 새 항목이 실렸다: 대상 판을 지금 회차로 적는다. 저장하면 version도 올라 앞서 본 카드로는 정하지 못한다
   * (같은 회차여도 적는다: 판을 올리는 것이 목적이다)
   */
  grew(turn: number): void {
    this.assertPending();
    this.put('target_version', turn);
  }

  /**
   * 카드에 전달 전 검토의 기록을 싣는다 (2026-11-29, ReviewLoop.trail): 세 단계를 통과했는지와 회차마다의 결과.
   * 같은 카드에 다음 회차가 실리면 그 회차의 기록으로 바뀐다
   */
  gated(trail: Readonly<Record<string, unknown>>): void {
    if (!this.isCard) throw new RuleViolation('결과 카드가 아니에요');
    this.assertPending();
    this.put('payload', { ...((this.row.payload ?? {}) as Record<string, unknown>), gate: trail });
  }

  /** 하나씩 정해도 되는 결재인가 (카드에 실리는 결재는 카드에서) */
  assertOwnDecision(): void {
    if (this.bundled) throw new RuleViolation('대화의 승인 요청이에요. 결과 카드에서 정해요');
  }

  get approved(): boolean {
    return this.row.status === Approval.APPROVED;
  }

  /** 승인한 설정 바꾸기이고, 적용되면 대표가 이어서 하기로 한 것인가 (O-2, propose_setting의 continue) */
  get continues(): boolean {
    const goOn = (this.row.payload as { continue?: unknown } | null)?.continue === true;
    return goOn && this.approved && this.row.action === Approval.SETTING_CHANGE;
  }

  /** 설정 바꾸기 한 줄 (승인 뒤 이어서의 지시문 틀 setting-continue): 설정 · 동작 · 대상 이름 · 관리자에게 보인 까닭 */
  get settingLine(): string {
    const p = (this.row.payload ?? {}) as Record<string, unknown>;
    const head = [p.setting, p.op, p.target_name].filter((v) => typeof v === 'string').join(' ');
    return this.row.note ? `${head}: ${this.row.note}` : head;
  }

  /**
   * 아직 기다리고 Moda가 정할 수 있는 승인 (ModaApprove, 2026-12-07). toolUrl을 주면 자동 모드의 붙이기도 본다
   * (ModaApprove.autoCovers, 2026-12-14: MCP 붙이기의 대상 주소, 다른 승인은 null)
   */
  modaMayDecide(toolUrl?: string | null): boolean {
    const { status, action, payload } = this.row;
    if (status !== Approval.PENDING) return false;
    if (ModaApprove.covers(action, payload)) return true;
    return toolUrl !== undefined && ModaApprove.autoCovers(action, payload, toolUrl);
  }

  /**
   * 승인한 동작의 실행 결과 (2026-12-07, 코드작업.md 9f): 대상 모듈의 결과 이벤트(ApprovalService.applyResult)나
   * 코어 안에서 바로 한 것(판단 · 훅 · 한도). 한 번만 적고, 다시 오면 그대로다 (false)
   */
  settle(succeeded: boolean, error: string | null, now: Date): boolean {
    if (!this.approved || this.row.outcome !== null) return false;
    this.put('outcome', succeeded ? 'done' : 'failed');
    this.put('outcome_error', ApprovalOutcome.errorOf(succeeded, error));
    this.put('outcome_at', now);
    return true;
  }

  /** 승인한 한도 올리기인가 (task 모듈 안의 일이라 이벤트를 기다리지 않고 같은 트랜잭션에서 한다) */
  get raisesLimit(): boolean {
    return this.approved && this.row.action === Approval.RAISE_LIMIT;
  }

  /** 주인의 결정 하나 */
  decide(decision: string, deciderId: string, note: string | null, now: Date): void {
    if (decision === Approval.APPROVE) this.approve(deciderId, note, now);
    else if (decision === Approval.REVISE) this.requestRevision(deciderId, note, now);
    else if (decision === Approval.REJECT) this.reject(deciderId, note, now);
    else throw new RuleViolation(`결정은 ${Approval.DECISIONS.join(' · ')} 중 하나예요`);
  }

  /** 승인: 대상을 가진 모듈이 이 이벤트를 받아 실행한다 */
  approve(deciderId: string, note: string | null, now: Date): void {
    this.close(Approval.APPROVED, deciderId, note, now);
    if (ApprovalOutcome.doneOnApprove(this.row.action)) this.settle(true, null, now);
    this.announce('task.approval.granted');
  }

  /** 사람이 아니라 서버 · 에이전트가 승인한다 (agent_decided): 기한이 지난 판단(L3, 추천안으로) */
  grantBy(agentId: string, note: string, now: Date): void {
    this.put('agent_decided', true);
    this.approve(agentId, note, now);
  }

  /** 답을 기다리는 기한 (L3 판단 승인). 지나면 DecisionLapseJob이 정한 대로 한다 */
  expireAt(at: Date | null): void {
    this.put('expires_at', at);
  }

  /** 판단 승인(DecisionAsk)에서 고른 안을 적는다 (승인 전에, null이면 추천안). 다른 결재면 그대로 */
  choose(choice: number | null): void {
    if (this.row.action !== DecisionAsk.ACTION) return;
    this.put('payload', DecisionAsk.picked(this.row.payload, choice));
  }

  reject(deciderId: string, note: string | null, now: Date): void {
    this.close(Approval.REJECTED, deciderId, note, now);
    this.announce('task.approval.rejected');
  }

  /** 고쳐 달라고 한다. 고칠 말이 없으면 에이전트가 무엇을 고칠지 알 수 없다 */
  requestRevision(deciderId: string, note: string | null, now: Date): void {
    if (!note?.trim()) throw new RuleViolation('고칠 내용을 적어 주세요');
    this.close(Approval.REVISION_REQUESTED, deciderId, note, now);
    this.announce('task.approval.revision_requested');
  }

  /** 작업이 취소되면 기다리던 결재도 닫는다 */
  cancel(): void {
    this.assertPending();
    this.put('status', Approval.CANCELLED);
    this.announce('task.approval.cancelled');
  }

  /** 결정을 작업에 옮긴다: 승인이면 실행을 기다리고, 고칠 일이면 에이전트에게 돌아가고, 거절이면 멈춘다 */
  applyTo(task: Task, now: Date): void {
    const r = this.row;
    // 판단 승인은 대상이 작업 자신이라 실행할 모듈이 없다: 고른 안 · 고쳐 말한 것을 받아 바로 다시 대기열로 (DecisionAsk)
    if (r.action === DecisionAsk.ACTION && r.status !== Approval.REJECTED) {
      task.reopen(Task.WAIT_APPROVAL);
      task.declare(DecisionAsk.answered(r.payload, r.note, r.agent_decided));
    } else if (r.action === HookAsk.ACTION && r.status === Approval.APPROVED) {
      // 훅이 승인을 받게 한 도구 호출 (P5): 승인한 호출을 그 일에 적고 다시 대기열로
      task.reopen(Task.WAIT_APPROVAL);
      task.declare(HookAsk.answered(r.payload));
    } else if (r.status === Approval.APPROVED) task.resume();
    else if (r.status === Approval.REVISION_REQUESTED)
      task.returnForRevision(r.note, r.target_kind, r.target_id, r.target_version);
    else if (r.status === Approval.REJECTED && r.action === HelpWait.ACTION) {
      // 같이 하기를 멈췄다 (반려 · 기한): 사람이 하지 않은 일이라 취소가 아니라 실패로 남긴다 (HelpWait)
      task.resume();
      task.fail(r.note ?? HelpWait.LAPSED, now);
    } else if (r.status === Approval.REJECTED) task.cancel(now);
  }

  /**
   * 서버가 기능 패키지의 판단으로 돌려보낸다 (K3b-2, PR 검토의 fix): 사람의 수정 요청이 아니라 agent_decided로 남아
   * 성적의 돌려보냄에 세지 않는다 (TaskScore.sentBack). 고칠 말은 늘 있어야 한다
   */
  sendBackBy(deciderId: string, note: string, now: Date): void {
    this.put('agent_decided', true);
    this.requestRevision(deciderId, note, now);
  }

  /** 대화에서 관리자가 한 말을 대표가 같이 하기에 전한다 (reply_worker, 2026-11-30): "이어서 하기"와 같다 */
  relayHelp(leadId: string, said: string, now: Date): void {
    if (this.row.action !== HelpWait.ACTION) throw new RuleViolation('같이 하기가 아니에요');
    this.put('agent_decided', true);
    this.requestRevision(leadId, `${HelpWait.RELAYED}${said.trim()}`, now);
  }

  view(): ApprovalView {
    return new ApprovalView(this.row, ApprovalBrief.of(this.row));
  }

  requestedView(): ApprovalRequestedView {
    return new ApprovalRequestedView(this.row);
  }

  /** propose_setting의 답: 결재와 바뀔 칸 (2026-11-15 C) */
  proposedView(): ApprovalProposedView {
    return new ApprovalProposedView(this.row);
  }

  private close(status: ApprovalStatus, deciderId: string, note: string | null, now: Date): void {
    this.assertPending();
    this.put('status', status);
    this.put('decided_by', deciderId);
    this.put('decided_at', now);
    if (note !== null) this.put('note', ApprovalForbidden.note(note));
  }

  private assertPending(): void {
    if (this.row.status !== Approval.PENDING)
      throw new RuleViolation(`이미 끝난 승인 요청이에요 (${this.row.status})`);
  }

  private announce(topic: string): void {
    const r = this.row;
    this.record(
      new DomainEvent(topic, 1, r.space_id, {
        approvalId: this.id,
        taskId: r.task_id,
        agentId: r.agent_id,
        action: r.action,
        targetKind: r.target_kind,
        targetId: r.target_id,
        targetVersion: r.target_version,
        decidedBy: r.decided_by,
        note: r.note,
        chatId: r.chat_id,
        // 바뀔 값 (설정 바꾸기): 그 설정을 가진 쪽이 승인 이벤트에서 읽는다 (다른 모듈 · 패키지는 task 표를 읽지 못한다)
        payload: r.payload ?? null,
      }),
    );
  }
}
