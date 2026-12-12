import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  BaseService,
  Conflict,
  Database,
  Forbidden,
  PackageService,
  PluginRegistry,
  RuleViolation,
  type Sql,
  type VersionInput,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { AgentEdit } from '../agent/agent-edit';
import { ApprovalRepository } from '../approval/approval.repository';
import { TurnBudgetQuery } from '../chat/turn-budget.query';
import { DecisionLog } from '../decision/decision-log';
import { OutputQuery } from '../output/output.query';
import { OutsideAgentRepository } from '../outside-agent/outside-agent.repository';
import { OutsideRoute } from '../outside-agent/outside-route.policy';
import { RunnerRepository } from '../runner/runner.repository';
import { SkillQuery } from '../skill/skill.query';
import { WorkItemSpecQuery } from '../work-item/work-item-spec.query';
import { CodeScope } from './code-scope';
import { DelegationPolicy } from './delegation.policy';
import { Lessons } from './lesson.policy';
import { LessonQuery } from './lesson.query';
import { ReviewEngine } from './review-engine';
import { SubtaskAfter } from './subtask-after.policy';
import type { SubtaskOrder } from './subtask-order.input';
import type { WaitSubtasksInput } from './subtask-wait.input';
import { SubtaskWait } from './subtask-wait.policy';
import { Task } from './task';
import { CreateTaskInput, type DelegateTaskInput, type TaskIdInput } from './task.input';
import { TaskQuery } from './task.query';
import { TaskRepository } from './task.repository';
import { TaskEngine } from './task-engine.policy';
import { TaskKinds } from './task-kinds';
import { TaskParent } from './task-parent.policy';
import { TaskRefs } from './task-refs.policy';
import { TaskRoomQuery } from './task-room.query';

// 작업 쓰기: 만들기와 취소(주인), 일 요청(이벤트), 위임(에이전트가 작업 토큰으로)과 하위 작업이 끝났을 때 위 작업 깨우기(에이전트).
// 팀원 기다리기 (2026-11-19, SubtaskWait): 기한 · 실패 · 관리자 재촉으로 먼저 깨우기, 더 기다리기(wait_subtasks).
// 러너 쪽(빌리기 · 진행 · 끝내기 · 돌려주기 · 끝난 임대 되돌리기)은 JobService.
// 잠그는 순서는 어디서나 작업 → 결재 → 에이전트.
@Injectable()
export class TaskService extends BaseService {
  constructor(
    db: Database,
    private readonly outputs: OutputQuery,
    private readonly query: TaskQuery,
    private readonly lessons: LessonQuery,
    private readonly skills: SkillQuery,
    private readonly plugins: PluginRegistry,
    private readonly packages: PackageService,
    private readonly specs: WorkItemSpecQuery,
    private readonly rooms: TaskRoomQuery,
    private readonly budget: TurnBudgetQuery,
  ) {
    super(db);
  }

  /** 콘솔에서 시키는 일. 같은 requestId가 다시 오면 처음 만든 작업을 돌려준다 */
  async create(actor: Actor, req: CreateTaskInput): Promise<Task> {
    actor.assertOwner();
    return this.open(actor, TaskService.spaceOf(actor), req);
  }

  /** 다른 모듈이 이벤트로 요청한 일 (에이전트가 부른다). 같은 이벤트가 두 번 와도 작업은 하나 */
  async request(actor: Actor, spaceId: string, req: CreateTaskInput): Promise<Task> {
    actor.assertCan(Actor.RUN);
    return this.open(actor, spaceId, req);
  }

  /**
   * 피드백에서 배우기 (2026-11-20, Lessons): 지난 배우기 뒤로 관리자의 수정 요청 메모가 쌓였고 열린 배우기 일이
   * 없으면 회고 에이전트(없거나 멈췄으면 대표, Moda 2 S4c 나머지)에게 일 하나(지시문 틀 lessons)를 맡긴다. 공간 · 날마다 하나
   */
  async learn(actor: Actor, spaceId: string): Promise<Task | null> {
    actor.assertCan(Actor.RUN);
    const learner = await this.lessons.learnerOf(actor, spaceId);
    if (learner === null) return null;
    const last = await this.lessons.last(actor, spaceId);
    const notes = await this.lessons.notes(actor, spaceId, last?.created_at ?? null);
    if (!Lessons.due(last, notes.length)) return null;
    const instruction = (await this.skills.prompts(actor, spaceId)).fill(
      'lessons',
      Lessons.fields(notes, await this.lessons.lessons(actor, spaceId)),
    );
    const req = CreateTaskInput.from({
      requestId: Lessons.requestId(spaceId, new Date()),
      agentId: learner,
      title: Lessons.TITLE,
      instruction,
      priority: Lessons.PRIORITY,
    });
    return this.open(actor, spaceId, req);
  }

  /** 주인이 멈춘다. 기다리던 결재도 닫고, 끝나지 않은 아래 작업(위임)도 함께 멈춘다 */
  async cancel(actor: Actor, req: VersionInput): Promise<Task> {
    actor.assertOwner();
    const spaceId = TaskService.spaceOf(actor);
    const now = new Date();
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const task = await tasks.lock(spaceId, req.id);
      task.assertVersion(req.version);
      // 잠그는 순서는 위 작업 → 아래 작업 → 결재 (작업은 모두 먼저 잠갔다)
      const below = await tasks.lockOpenDescendants(task.id);
      await TaskService.stop(tx, tasks, [task, ...below], now);
      return task;
    });
  }

  /**
   * 에이전트가 바로 아래 팀에게 하위 작업을 맡긴다 (delegate_task). 작업은 하위 작업을 기다리고,
   * 러너는 결재 대기처럼 AI를 끄고 제출하지 않는다. 같은 request_id들로 다시 보내면 처음 만든 하위 작업을 돌려준다.
   */
  async delegate(actor: Actor, req: DelegateTaskInput): Promise<readonly Task[]> {
    const agent = AgentActor.require(actor);
    const { spaceId, agentId, taskId } = agent;
    const now = new Date();
    // 대상 없이 맡긴 browse 일은 관리자가 보던 화면의 사이트 일로 (B3, 이 화면 참조), 아니면 브라우저 작업의 사이트로 (C)
    const self = await this.query.delegatorOf(actor);
    const screened = req.subtasks.map((s) => s.onScreen(TaskRefs.of(self.payload)));
    const bare = screened.some((s) => s.fields.kind === 'browse' && !s.fields.target_kind);
    const site = bare ? await this.rooms.siteOf(actor) : null;
    // 맨 위 일은 설계(set_plan)의 단계를 가리켜 맡기고, 단계의 목표가 완료 조건 · 단계 검토가 된다 (2026-12-08 설계 먼저).
    // 뒤의 검사(완료 조건이 꼭 있어야 하는 종류 등)가 채운 값을 보도록 먼저
    const placed = screened.map((s) => s.onRoomSite(site));
    const subtasks = DelegationPolicy.designed(self, placed);
    const kinds = subtasks.map((s) => String(s.fields.kind ?? Task.GENERAL));
    // 대상이 꼭 있어야 하는 종류(browse)는 이 화면으로 채운 뒤에도 대상이 없으면 거절 (B4: 둘러보기는 없앴다)
    TaskKinds.assertTarget(
      kinds.map((kind, i) => ({ kind, targetKind: subtasks[i]?.fields.target_kind })),
    );
    // 대상 종류를 등록한 기능 패키지의 위임 지킴이가 먼저 본다 (플러그인 API 0.9: 읽기만, 트랜잭션 밖. 거절은 RuleViolation)
    await this.guardTargets(agent, subtasks);
    // 좁힌 범위의 일(바깥 요청)은 일반 · 만들기 일만 맡긴다
    await this.rooms.assertKinds(actor, kinds);
    // 대화의 요청 하나가 예산(시간 · 토큰 · 실행)을 넘었으면 더 맡기지 않는다 (2026-12-08)
    await this.budget.assertLeft(actor, now);
    // 고른 작업(G3)은 이 공간의 보관하지 않은 작업이어야 한다 (바깥 요청의 대화는 늘 그 대화의 작업이라 고르지 못한다)
    const rooms = subtasks.flatMap((s) => (s.roomId === null ? [] : [s.roomId]));
    await this.rooms.assertRooms(actor, rooms);
    // 고른 일감(P3)은 열린 일감, 코드 · 만들기는 완료 조건과 함께, 설계 단계가 있는 일감의 개발은 설계서가 먼저 (P8, D29)
    const specs = subtasks.map((s) => s.specOrder());
    await this.specs.assertDelegable(actor, specs);
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const parent = await tasks.lock(spaceId, taskId);
      const agents = new AgentRepository(tx);
      const org = await agents.all(spaceId);
      const manager = org.find((a) => a.id === agentId);
      if (!manager) throw new Forbidden(Actor.AGENT);
      // 담당을 비운 하위 작업은 덜 바쁜 에이전트에게 (D3). 바깥 에이전트는 빼고, outside 일 ⇔ 바깥 에이전트 · 길 · 한도 · 비공개 참조 (O1)
      const [outside, used] = await new OutsideAgentRepository(tx).withUse(spaceId, now);
      const loads = await agents.loads(spaceId);
      const orders = OutsideRoute.assign(manager, org, outside, loads, subtasks);
      OutsideRoute.assert(org, outside, used, orders, TaskRefs.of(self.payload));
      // 고른 엔진(2026-11-28)은 지금 그 엔진으로 일할 러너가 있어야 한다 (runners.engines)
      const chosen = orders.map((s) =>
        TaskEngine.forSubtask(s.engine, org.find((a) => a.id === s.toAgentId)?.tool ?? ''),
      );
      if (chosen.some((e) => e !== null))
        TaskEngine.assertLive(
          chosen,
          await new RunnerRepository(tx).liveEngines(spaceId, TaskEngine.liveSince(now)),
        );
      // 순서가 있는 위임 (D2): after가 있는 하위 작업은 앞 단계가 끝나면 서버가 만든다 (SubtaskService)
      const { now: first, later } = SubtaskAfter.split(orders);
      const kinds = orders.map((s) => String(s.fields.kind ?? Task.GENERAL));
      TaskKinds.assertReady(kinds, this.plugins.packageTools());
      const keyOf = (requestId: string) => DelegationPolicy.requestIdOf(parent.id, requestId);
      const keys = first.map((s) => keyOf(s.requestId));
      const before = await tasks.findByRequests(spaceId, keys);
      if (before.length > 0) {
        // 응답을 놓쳐 같은 호출을 다시 보냈다: 그때 만든 것을 그대로. 일부만 겹치면 다른 호출이다
        if (before.length === keys.length)
          return keys.map((k) => before.find((t) => t.requestId === k) as Task);
        throw new Conflict('이미 쓴 request_id예요. 새 하위 작업에는 새 request_id를 써 주세요');
      }
      const siblings = await tasks.children(parent.id);
      parent.assertCanDelegate(agentId, req.subtasks.length, siblings.length, now);
      const order = (s: SubtaskOrder) =>
        parent.subtask(manager, org.find((a) => a.id === s.toAgentId) ?? null, s, now);
      later.forEach(order); // 받는 쪽 · 종류 · 한도는 지금 본다 (만들기는 앞 단계 뒤)
      const made = first.map(order);
      // 코드 하위 작업끼리(아직 안 끝난 형제 포함) 고칠 곳이 겹치면 PR이 부딪친다
      CodeScope.assertApart(
        [...siblings.filter((t) => t.open), ...made].flatMap((t) => t.codeScope ?? []),
      );
      for (const child of made)
        if (!(await tasks.insertOnce(child)))
          throw new Conflict('같은 하위 작업이 동시에 만들어졌어요. 다시 보내 주세요');
      const until = SubtaskWait.until(now, req.waitMinutes, kinds);
      if (later.length > 0) parent.declare((p) => SubtaskAfter.hold(p, later, keyOf));
      parent.waitForSubtasks(`하위 작업 ${req.subtasks.length}개를 맡겼어요`, until, now);
      await tasks.save(parent);
      await new DecisionLog(tx).delegated({ spaceId, taskId, agentId }, orders, req, now);
      return made;
    });
  }

  /** 하위 작업의 대상 종류(target_kind)마다 그 종류를 등록한 패키지의 지킴이를 맡기는 에이전트의 자격으로 돌린다 */
  private async guardTargets(actor: AgentActor, subtasks: readonly SubtaskOrder[]): Promise<void> {
    for (const s of subtasks) {
      const targetKind = s.fields.target_kind ?? null;
      if (!targetKind) continue;
      for (const guard of this.plugins.guardsFor(targetKind))
        await this.packages.run(actor, guard.found, {
          space_id: actor.spaceId,
          agent_id: actor.agentId,
          task_id: actor.taskId,
          target_kind: targetKind,
          target_id: s.fields.target_id ?? null,
          kind: s.fields.kind ?? Task.GENERAL,
          title: s.fields.title ?? '',
          instruction: s.fields.instruction ?? '',
        });
    }
  }

  /**
   * 먼저 깨어난 위 작업이 끝나지 않은 하위 작업을 더 기다린다 (MCP wait_subtasks). 위임처럼 라운드 하나를 쓴다.
   * cancel의 하위 작업(바로 아래, 끝나지 않은 것)은 그 아래까지 멈추고, 남은 것을 기한까지 기다린다.
   * 남은 것이 없으면 러너가 AI를 끈 뒤 곧 깨운다 (그사이 끝난 결과는 다음 실행이 받는다). 답은 기다리는 하위 작업
   */
  async waitMore(actor: Actor, req: WaitSubtasksInput): Promise<readonly Task[]> {
    const { spaceId, agentId, taskId } = AgentActor.require(actor);
    const now = new Date();
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const parent = await tasks.lock(spaceId, taskId);
      // 기다리기도 위임처럼 살아 있는 임대 · 라운드 한도 · 관리자 재촉을 본다 (한 번 더 맡기는 것과 같은 자리)
      parent.assertCanDelegate(agentId, 1, 0, now);
      const children = await tasks.children(parent.id);
      const open = children.filter((c) => c.open && !req.cancel.includes(c.id));
      SubtaskWait.assertLeft(open.length, req.cancel.length);
      const stopping: Task[] = [];
      for (const id of req.cancel) {
        const child = children.find((c) => c.id === id && c.open);
        if (!child) throw new RuleViolation(`끝나지 않은 바로 아래 하위 작업이 아니에요: ${id}`);
        const locked = await tasks.lockById(child.id);
        if (locked) stopping.push(locked, ...(await tasks.lockOpenDescendants(child.id)));
      }
      await TaskService.stop(tx, tasks, stopping, now);
      const until =
        open.length > 0 ? SubtaskWait.until(now, req.minutes, []) : SubtaskWait.soon(now);
      parent.waitForSubtasks(`하위 작업 ${open.length}개를 더 기다려요`, until, now);
      await tasks.save(parent);
      return open;
    });
  }

  /** 관리자가 지금까지의 결과로 답하라고 한다 (대화의 팀 칸 "지금까지로 답하기"). 기다리는 중이면 바로 깨운다 */
  async hurry(actor: Actor, req: TaskIdInput): Promise<Task> {
    actor.assertOwner();
    const spaceId = TaskService.spaceOf(actor);
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const task = await tasks.lock(spaceId, req.id);
      task.hurry(new Date());
      await tasks.save(task);
      return task;
    });
  }

  /**
   * 판단 바꾸기 (L1 중간 판단 알림, POST api/tasks/:id/wake): 관리자가 팀의 판단을 바꾸는 덧붙인 말을 보낸 뒤, 팀원을 기다리는
   * 회차를 먼저 깨운다. 재촉(hurry)과 달리 다시 맡기기 · 기다리기를 막지 않는다 (바뀐 판단의 단계부터 다시 맡겨야 해서)
   */
  async wake(actor: Actor, req: TaskIdInput): Promise<Task> {
    actor.assertOwner();
    const spaceId = TaskService.spaceOf(actor);
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const task = await tasks.lock(spaceId, req.id);
      if (!task.waitingForSubtasks) throw new Conflict('하위 작업을 기다리는 일이 아니에요');
      task.wakeAfterSubtasks(SubtaskWait.CHANGE, new Date());
      await tasks.save(task);
      return task;
    });
  }

  /** 기다리는 기한이 지난 위 작업을 깨운다 (마감 작업 SubtaskWaitJob). 하나씩 잠가 기한을 다시 본다 */
  async wakeOverdue(actor: Actor, ids: readonly string[], now: Date): Promise<void> {
    actor.assertCan(Actor.RUN);
    for (const id of ids)
      await this.transaction(async (tx) => {
        const tasks = new TaskRepository(tx);
        const task = await tasks.lockById(id);
        if (!task) return;
        task.wakeIfOverdue(now);
        await tasks.save(task);
      });
  }

  private async open(actor: Actor, spaceId: string, req: CreateTaskInput): Promise<Task> {
    const task = Task.open(spaceId, req.requestId, req.fields, new Date());
    TaskKinds.assertReady([String(req.fields.kind)], this.plugins.packageTools());
    TaskKinds.assertTarget([{ kind: String(req.fields.kind), targetKind: req.fields.target_kind }]);
    // 만들기의 재료 결과물은 트랜잭션 밖에서 미리 본다. 그사이 휴지통에 가면 러너가 받을 때 빼고 기록한다
    const materials = task.makeMaterials;
    if (materials !== null && materials.outputs.length > 0)
      materials.assertLive(await this.outputs.liveIds(actor, spaceId, materials.outputs));
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      // 요청한 작업 아래에 붙인다 (TaskParent, 2026-12-07). 잠그는 순서: 위 작업 → 새 작업
      const above = await tasks.lockParentRow(req.parentId);
      const under = TaskParent.fields(spaceId, above);
      const { agent_id: agentId = null } = req.fields;
      if (agentId !== null) await new AgentRepository(tx).load(spaceId, agentId);
      // 담당을 비워 온 일: 역할이 정해진 종류는 그 역할 에이전트, 대표가 맡는 종류는 대표 (AgentEdit.assignee)
      const now = new Date();
      const kind = String(req.fields.kind);
      const assigned =
        agentId !== null ? null : await new AgentEdit(tx, spaceId).assignee(kind, now);
      const fields = { ...req.fields, ...under, agent_id: assigned?.id ?? agentId };
      const owned = Task.open(spaceId, req.requestId, fields, now);
      // 검토 일(PR 검토 code_review)은 만든 쪽과 다른 엔진으로 (K3b-2)
      if (assigned !== null && TaskKinds.roleOf(kind) !== null)
        await new ReviewEngine(tx, spaceId).pick(owned, req.fields.payload, assigned, now);
      if (!(await tasks.insertOnce(owned))) return tasks.findByRequest(spaceId, req.requestId);
      // 도구로 연 일을 요청한 작업이 기다린다 (parentWaits, 2026-12-07): 돌고 있으면 기다리게 해 러너가 AI를 끄고,
      // 이 일이 끝나면 SubtaskSettledHandler가 깨운다. 이미 끝났으면 위에서 붙이지 않았다 (따로 돈다)
      const parent = TaskParent.waits(above, under, req.parentWaits)
        ? await tasks.lockById(above.id)
        : null;
      parent?.waitForSubtasks(...SubtaskWait.opened(now, String(req.fields.title)));
      if (parent) await tasks.save(parent);
      return owned;
    });
  }

  /** 작업들을 멈추고 기다리던 결재도 닫는다. 작업은 모두 먼저 잠가 둔다 (잠그는 순서: 작업 → 결재) */
  private static async stop(
    tx: Sql,
    tasks: TaskRepository,
    list: readonly Task[],
    now: Date,
  ): Promise<void> {
    const approvals = new ApprovalRepository(tx);
    for (const one of list) {
      one.cancel(now);
      await tasks.save(one);
      const pending = await approvals.lockPending(one.id);
      if (!pending) continue;
      pending.cancel();
      await approvals.save(pending);
    }
  }

  private static spaceOf(actor: Actor): string {
    if (!actor.spaceId) throw new Forbidden(Actor.RUN);
    return actor.spaceId;
  }
}
