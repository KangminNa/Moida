import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  BaseService,
  CapabilityRegistry,
  Database,
  Forbidden,
  Idempotency,
  Lookups,
  PluginRegistry,
  RuleViolation,
  type Sql,
  SystemActor,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { ApiApproval } from '../api-connector/api-approval.policy';
import { ChatResult } from '../chat/chat-result.policy';
import { OutputRepository } from '../output/output.repository';
import type { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { Approval } from './approval';
import type {
  ApprovalResultInput,
  DecideApprovalInput,
  RequestApprovalInput,
} from './approval.input';
import { ApprovalRepository } from './approval.repository';
import { ApprovalRetarget } from './approval-retarget.policy';
import { DecisionAsk } from './decision-ask.policy';
import { HelpWait } from './help-wait.policy';

// 결재 쓰기: 에이전트가 올리고, 주인이 정하고, 실행 결과로 작업을 끝낸다.
// 결재와 작업은 함께 바뀌어야 해서 같은 트랜잭션에서 두 묶음을 쓴다 (객체설계 9장).
// 잠그는 순서는 어디서나 작업 → 결재 → 에이전트.
@Injectable()
export class ApprovalService extends BaseService {
  private static readonly REQUEST = 'request_approval';
  private static readonly RETARGET = 'approval_retarget';

  constructor(
    db: Database,
    private readonly lookups: Lookups,
    private readonly capabilities: CapabilityRegistry,
    private readonly plugins: PluginRegistry,
  ) {
    super(db);
  }

  /**
   * MCP request_approval (Moida 2 S1): 능력으로 옮긴 동작은 받지 않는다 (부르는 길 하나: 그 능력의 도구로).
   * 아직 옮기지 않은 동작(기능 패키지의 결재 등)만 여기로 온다
   */
  ask(actor: Actor, asked: RequestApprovalInput): Promise<Approval> {
    const { action } = asked.fields;
    if (this.capabilities.has(action)) {
      const capability = this.capabilities.get(action);
      throw new RuleViolation(
        capability.exposed
          ? `${action}은 ${capability.toolName} 도구로 올려요 (대상 · 버전은 서버가 정해요)`
          : `${action}은 서버가 올려요`,
      );
    }
    const fromPackage = this.plugins.packageCapabilities().find((c) => c.name === action);
    if (fromPackage) throw new RuleViolation(`${action}은 ${fromPackage.toolName} 도구로 올려요`);
    return this.request(actor, asked);
  }

  /**
   * 에이전트가 작업 토큰으로 올린다. 작업은 waiting이 된다. 같은 request_id는 처음 결재를 돌려준다.
   * payload: 능력을 부른 승인의 입력 (Moida 2 S1, `{ input }`), 승인 뒤 같은 입력으로 실행한다
   */
  async request(
    actor: Actor,
    asked: RequestApprovalInput,
    payload: Readonly<Record<string, unknown>> | null = null,
  ): Promise<Approval> {
    actor.assertCan(Actor.AGENT);
    if (!(actor instanceof AgentActor) || !actor.spaceId) throw new Forbidden(Actor.AGENT);
    const { spaceId, agentId, taskId } = actor;
    if (ApiApproval.SERVER_ONLY.includes(asked.fields.action))
      throw new RuleViolation(`${asked.fields.action}는 서버가 올려요 (propose_api · api_run)`);
    const req = await this.atLiveVersion(actor, asked);
    const now = new Date();
    return this.transaction(async (tx) => {
      const approvals = new ApprovalRepository(tx);
      // request_id는 AI가 만든다. 다른 작업에서 같은 값을 써도 앞 결재가 돌아오지 않게 작업마다 센다
      const once = new Idempotency(tx, taskId, req.requestId, ApprovalService.REQUEST);
      const before = await once.previous();
      if (before) return approvals.load(spaceId, String(before.approvalId));
      const tasks = new TaskRepository(tx);
      const task = await tasks.lock(spaceId, taskId);
      const agent = await new AgentRepository(tx).load(spaceId, agentId);
      // 대화의 일이면 결과 카드에 실린다 (2차 2단계): 사람에게 따로 알리지 않는다
      const chatId = await tasks.chatOf(taskId);
      const approval = Approval.request(task, agent, req.fields, now, chatId, payload);
      await tasks.save(task);
      await approvals.save(approval);
      await once.remember({ approvalId: approval.id });
      return approval;
    });
  }

  /** 주인이 정한다. 승인이면 task.approval.granted를 남기고, 실행은 대상을 가진 모듈이 한다 */
  async decide(actor: Actor, req: DecideApprovalInput): Promise<Approval> {
    actor.assertOwner();
    const { spaceId, id: deciderId } = actor;
    if (!spaceId || !deciderId) throw new Forbidden('owner');
    const now = new Date();
    return this.transaction(async (tx) => {
      const seen = await new ApprovalRepository(tx).load(spaceId, req.id);
      if (seen.isCard) return this.decideCard(tx, spaceId, deciderId, req, now);
      seen.assertOwnDecision();
      const { approval, tasks, task } = await this.lockWithTask(tx, spaceId, req.id);
      approval.assertVersion(req.version);
      if (req.decision === Approval.APPROVE) approval.choose(req.choice);
      approval.decide(req.decision, deciderId, req.note, now);
      if (task) {
        approval.applyTo(task, now);
        await tasks.save(task);
      }
      await new ApprovalRepository(tx).save(approval);
      if (approval.raisesLimit) {
        const agents = new AgentRepository(tx);
        const agent = await agents.lock(spaceId, approval.targetId);
        agent.raiseLimit();
        await agents.save(agent);
      }
      return approval;
    });
  }

  /**
   * 기한이 지난 결재 (L3, DecisionLapseJob): 판단 승인은 추천안으로 승인하고 일을 잇는다. 하나씩 잠가 다시 본다
   * (그사이 사람이 정했으면 그대로). 기한이 있는 결재는 지금 판단 승인뿐이다
   */
  async lapse(actor: Actor, due: readonly { space_id: string; id: string }[], now: Date) {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    for (const { space_id: spaceId, id } of due)
      await this.transaction(async (tx) => {
        const { approval, tasks, task } = await this.lockWithTask(tx, spaceId, id);
        // 그사이 사람이 정했으면 그대로 (기한은 바뀌지 않는다: 목록에서 이미 지난 것만 왔다)
        if (approval.status !== Approval.PENDING) return;
        const by = approval.agentId ?? approval.targetId;
        if (approval.action === HelpWait.ACTION) approval.reject(by, HelpWait.LAPSED, now);
        else {
          approval.choose(null);
          approval.grantBy(by, DecisionAsk.LAPSED, now);
        }
        if (task) approval.applyTo(task, now);
        if (task) await tasks.save(task);
        await new ApprovalRepository(tx).save(approval);
      });
  }

  /**
   * 다른 모듈이 알린 실행 결과로 작업을 끝낸다. 같은 이벤트가 두 번 와도 결과가 같다.
   * 모르는 결재나 작업이 없는 결재의 결과는 그냥 넘어간다. 승인 뒤 대상만 바뀌어 막혔으면(retarget) 실패로 끝내지 않고
   * 그 버전으로 승인을 다시 올린다 (2026-12-01, 결재마다 한 번)
   */
  async applyResult(actor: Actor, spaceId: string, req: ApprovalResultInput): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const now = new Date();
    await this.transaction(async (tx) => {
      const seen = await new ApprovalRepository(tx).findIn(spaceId, req.approvalId);
      if (!seen?.approved || seen.taskId === null) return;
      const tasks = new TaskRepository(tx);
      const task = await tasks.lock(spaceId, seen.taskId);
      if (req.retarget !== null && (await this.retarget(tx, seen, task, req.retarget, now))) return;
      if (req.continues) task.continueAfterApproval(now);
      else task.concludeExecution(req.succeeded, req.error, now);
      await tasks.save(task);
    });
  }

  /**
   * 결과 카드의 결정 (2차 2단계). 승인: 고른 결재는 승인(대상을 가진 모듈이 실행), 고르지 않은 결재는 반려,
   * 고르지 않은 결과물은 휴지통으로. 반려: 결과물을 모두 휴지통으로. 수정 요청 · 반려 뒤의 일(회차 멈추기, 다음 회차)은
   * 이벤트를 받은 ChatCardHandler가 한다. 잠그는 순서: 실린 결재의 작업 → 카드 → 실린 결재 → 결과물
   */
  private async decideCard(
    tx: Sql,
    spaceId: string,
    deciderId: string,
    req: DecideApprovalInput,
    now: Date,
  ): Promise<Approval> {
    const approvals = new ApprovalRepository(tx);
    const tasks = new TaskRepository(tx);
    const seen = await approvals.inCard(req.id);
    const held = new Map<string, Task>();
    for (const id of [...new Set(seen.flatMap((a) => (a.taskId ? [a.taskId] : [])))].sort())
      held.set(id, await tasks.lock(spaceId, id));
    const card = await approvals.lock(spaceId, req.id);
    card.assertVersion(req.version);
    const actions: Approval[] = [];
    for (const one of seen) actions.push(await approvals.lock(spaceId, one.id));
    const outputs = new OutputRepository(tx);
    const made = await outputs.lockInCard(card.id);
    const picked = ChatResult.picked(req.picked, [
      ...actions.map((a) => a.id),
      ...made.map((o) => o.id),
    ]);
    card.decide(req.decision, deciderId, req.note, now);
    await approvals.save(card);
    if (card.status === Approval.REVISION_REQUESTED) return card;
    const keep = card.approved;
    for (const action of keep ? actions : []) {
      if (action.status !== Approval.PENDING) continue;
      if (picked.has(action.id)) action.approve(deciderId, null, now);
      else action.reject(deciderId, null, now);
      const task = action.taskId ? held.get(action.taskId) : undefined;
      if (task) {
        action.applyTo(task, now);
        await tasks.save(task);
      }
      await approvals.save(action);
    }
    for (const output of made) {
      if (keep && picked.has(output.id)) continue;
      output.trash(now);
      await outputs.save(output);
    }
    return card;
  }

  /** 글 발행은 글의 지금 버전으로 (ApprovalRetarget.ACTIONS): 트랜잭션 밖에서 묻고, 글을 찾지 못하면 AI가 준 버전 그대로 (실행이 까닭을 낸다) */
  private async atLiveVersion(
    actor: Actor,
    req: RequestApprovalInput,
  ): Promise<RequestApprovalInput> {
    const { action, target_id: id } = req.fields;
    if (!ApprovalRetarget.ACTIONS.includes(action)) return req;
    const live = (await this.lookups.visible('post-version', actor, [id])).get(id);
    return live === undefined ? req : req.atVersion(Number(live));
  }

  /** 승인한 결재를 바뀐 버전으로 다시 올린다. 실행 결과를 기다리는 작업일 때만, 같은 결재는 한 번. 올렸으면 true */
  private async retarget(
    tx: Sql,
    seen: Approval,
    task: Task,
    version: number,
    now: Date,
  ): Promise<boolean> {
    if (!task.open) return false;
    const once = new Idempotency(tx, seen.id, ApprovalService.RETARGET, ApprovalService.RETARGET);
    if (await once.previous()) return true;
    const again = ApprovalRetarget.of(seen, task, version, now);
    await new TaskRepository(tx).save(task);
    await new ApprovalRepository(tx).save(again);
    await once.remember({ approvalId: again.id });
    return true;
  }

  /** 잠그기 전에 어느 작업의 결재인지 읽고, 작업 → 결재 순서로 잠근다 */
  private async lockWithTask(tx: Sql, spaceId: string, approvalId: string) {
    const approvals = new ApprovalRepository(tx);
    const tasks = new TaskRepository(tx);
    const seen = await approvals.load(spaceId, approvalId);
    const task = seen.taskId === null ? null : await tasks.lock(spaceId, seen.taskId);
    return { approval: await approvals.lock(spaceId, approvalId), tasks, task };
  }
}
