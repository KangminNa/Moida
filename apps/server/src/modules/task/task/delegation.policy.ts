import { Actor, Forbidden, RuleViolation } from '../../platform';
import type { Agent } from '../agent/agent';
import { ModelTier } from '../agent/model-tier.policy';
import { ChatPlace } from '../chat/chat-place.policy';
import { TurnBrief } from '../chat/turn-brief.policy';
import type { TaskNew, TaskRow } from '../task.tables';
import { CodeScope } from './code-scope';
import { DelegationChain } from './delegation-chain.policy';
import type { SubtaskOrder } from './subtask-order.input';
import { SubtaskWait } from './subtask-wait.policy';
import { TaskEngine } from './task-engine.policy';
import { TaskKinds } from './task-kinds';
import { TaskPlan } from './task-plan.policy';
import { TaskRefs } from './task-refs.policy';

// 나누기 하나의 판단 (Task.assertCanDelegate · subtask가 부른다): 한도와 하위 작업의 모양. 받는 쪽 · 종류는 코드가 막고 LLM에게 맡기지 않는다.
// 에이전트는 Moda 하나다 (2026-12-14): Moda가 계획(set_plan)하고 직접 하며, 나누기(split)는 Moda 자신을 하나 더 띄운다.
// 나눠 띄운 Moda(깊이 1 이상)는 다시 나누지 않는다 (코드만 경로를 좁혀 한 번 더, NESTED 한도). 바깥 에이전트에게는 to_agent_id로 (O1).
// 같은 일을 되돌려 맡기거나 받은 지시를 통째로 넘기지 않는다(DelegationChain).
// 검토 · 검증 일과 도구 목록을 정해 둔 일(신고 검토)은 맡기지 않는다 (mayDelegate).
// 비공개를 읽은 대화에서 브라우저 일을 막던 규칙은 없앴다. 바깥을 바꾸는 동작은 원칙 7대로 승인 뒤, 비밀값은 원칙 8대로 AI 밖
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class DelegationPolicy {
  /** 위임 한도: 깊이(주인이 맡긴 작업이 0), 작업 하나가 위임하는 횟수, 한 번에, 작업 하나에 (맨 위 일: 대표 · 관리자가 맡긴 일) */
  static readonly DEPTH_MAX = 2;
  static readonly ROUNDS_MAX = 3;
  static readonly DELEGATE_AT_ONCE = 5;
  static readonly SUBTASKS_MAX = 10;
  /** 위임받은 일(깊이 1 이상)이 다시 맡길 때의 한도: 라운드 · 한 번에 · 작업 하나에 (2026-11-28 에이전트도 맡김) */
  static readonly NESTED = { rounds: 2, atOnce: 3, subtasks: 5 } as const;

  /**
   * 이 일에서 맡길 수 있는가 (깊이 한도 안, 검토 · 검증 일이 아님, 도구 목록을 정해 둔 종류가 아님). 아니면 러너에 에이전트 목록을 싣지 않는다.
   * 나누기는 한 층 (2026-12-08 설계 먼저, 2026-12-14 Moda 하나): 나눠 받은 일은 다시 나누지 않는다. 코드 일만 경로를 나눠 한 번 더 (CodeScope)
   */
  static mayDelegate(task: Pick<TaskRow, 'kind' | 'depth' | 'payload'>): boolean {
    const p = (task.payload ?? {}) as { verifyOf?: unknown; chat?: { review?: unknown } };
    return (
      task.depth < DelegationPolicy.DEPTH_MAX &&
      (task.depth === 0 || task.kind === 'code') &&
      TaskKinds.maySplit(task.kind) &&
      p.verifyOf === undefined &&
      p.chat?.review !== true
    );
  }

  /** 이 권한을 가진 에이전트에게 맡길 수 있는 일의 종류 (팀원 정보의 kinds) */
  static kindsFor(scopes: readonly string[]): readonly string[] {
    return TaskKinds.DELEGABLE.filter((kind) =>
      (TaskKinds.SCOPES[kind] ?? []).every((scope) => scopes.includes(scope)),
    );
  }

  /**
   * 맡기는 쪽은 Moda, 받는 쪽은 Moda 자신이나 바깥 에이전트(Agent.manages), 종류는 나눌 수 있는 것(delegable),
   * 받는 쪽은 그 일에 필요한 권한(needs)을 가졌는가 (권한은 모두 같아 옛 판 · 잘못된 값만 걸린다)
   */
  static assert(
    manager: Agent,
    worker: Agent | null,
    kind: string,
    delegable: readonly string[],
    needs: readonly string[],
  ): asserts worker is Agent {
    if (worker === null) throw new Forbidden(Actor.AGENT, '맡을 에이전트가 없어요');
    if (!manager.manages(worker))
      throw new Forbidden(Actor.AGENT, '나누기는 Moda 자신에게, 아니면 바깥 에이전트에게만 맡겨요');
    if (!delegable.includes(kind))
      throw new RuleViolation(`맡길 수 있는 일은 ${delegable.join(' · ')}예요: ${kind}`);
    if (!needs.every((scope) => worker.scopes.includes(scope)))
      throw new RuleViolation(`${worker.name}의 권한으로는 할 수 없는 일이에요: ${kind}`);
  }

  /**
   * 이번에 count개를 맡길 수 있는가 (위 작업이 살아 있는 임대로 일하는 중인지는 Task가 본다).
   * 한 번에 DELEGATE_AT_ONCE개, 작업 하나에 SUBTASKS_MAX개(made는 이미 맡긴 수), 깊이 DEPTH_MAX, 라운드 ROUNDS_MAX까지
   */
  static assertLimits(
    parent: Pick<TaskRow, 'kind' | 'depth' | 'rounds' | 'payload'>,
    count: number,
    made: number,
  ): void {
    const P = DelegationPolicy;
    const { atOnce, subtasks, rounds } = P.limitsOf(parent);
    SubtaskWait.assertNotHurried(parent.payload);
    if (TurnBrief.asked(parent.payload))
      throw new RuleViolation('목표 확인 질문을 했어요. 관리자의 답이 오는 다음 회차에서 맡겨요');
    if (count < 1 || count > atOnce)
      throw new RuleViolation(`한 번에 1~${atOnce}개를 맡길 수 있어요 (한도)`);
    if (made + count > subtasks)
      throw new RuleViolation(
        `작업 하나가 맡길 수 있는 하위 작업은 ${subtasks}개예요 (한도, 이미 ${made}개)`,
      );
    if (parent.depth + 1 > P.DEPTH_MAX)
      throw new RuleViolation(`위임은 ${P.DEPTH_MAX}단계까지예요 (한도)`);
    if (parent.depth > 0 && parent.kind !== 'code')
      throw new RuleViolation('나눠 받은 일은 다시 나누지 않아요. 직접 하고 결과로 알려 주세요');
    if (!P.mayDelegate(parent)) throw new RuleViolation('검토 · 검증 일에서는 맡기지 않아요');
    if (parent.rounds + 1 > rounds)
      throw new RuleViolation(
        `작업 하나가 위임하거나 더 기다릴 수 있는 횟수는 ${rounds}번이에요 (한도)`,
      );
  }

  /**
   * 맨 위 일(깊이 0)은 설계를 먼저 정하고(set_plan) 하위 작업마다 그 단계 번호(step)를 가리킨다 (2026-12-08 설계 먼저).
   * 단계의 목표가 비운 완료 조건이 되고 코드 아닌 일은 단계 검토를 받는다 (SubtaskOrder.forStep). 아래 일(코드 나누기)은 그대로
   */
  static designed(
    parent: Pick<TaskRow, 'depth' | 'payload'>,
    orders: readonly SubtaskOrder[],
  ): SubtaskOrder[] {
    if (parent.depth > 0) return [...orders];
    const design = TaskPlan.of(parent.payload)?.design ?? [];
    if (design.length === 0)
      throw new RuleViolation(
        '먼저 set_plan으로 설계를 정해요: 왜 · 단계마다 무엇을 · 왜 · 목표',
      ).because('design_required');
    return orders.map((order) => {
      const step = order.step === null ? null : design[order.step - 1];
      if (!step)
        throw new RuleViolation(
          `하위 작업마다 설계의 단계 번호(step, 1~${design.length})를 적어요`,
        ).because('design_required');
      return order.forStep(step.goal);
    });
  }

  /** 이 일의 한도: 맨 위 일은 그대로, 위임받은 일은 NESTED */
  private static limitsOf(parent: Pick<TaskRow, 'depth'>) {
    const P = DelegationPolicy;
    if (parent.depth > 0) return P.NESTED;
    return { rounds: P.ROUNDS_MAX, atOnce: P.DELEGATE_AT_ONCE, subtasks: P.SUBTASKS_MAX };
  }

  /**
   * 하위 작업의 담당 (2026-12-14 Moda 하나): 나누기는 Moda 자신을 하나 더 띄우는 일이라 늘 맡기는 쪽 자신이다.
   * 담당(to_agent_id)은 바깥 에이전트(O1)에게 맡길 때만 적는다 (그 밖의 에이전트는 assert가 막는다)
   */
  static assign(manager: Agent, orders: readonly SubtaskOrder[]): SubtaskOrder[] {
    return orders.map((order) => (order.toAgentId === null ? order.assigned(manager.id) : order));
  }

  /** 위임에 쓰는 하위 작업의 request_id. AI가 만든 값을 위 작업마다 따로 센다 */
  static requestIdOf(parentId: string, requestId: string): string {
    return `delegate:${parentId}:${requestId}`;
  }

  /** 이 작업이 아직 위임할 수 있는 횟수 (러너가 일과 함께 받는다). 맡길 수 없는 일이면 0 */
  static roundsLeft(parent: Pick<TaskRow, 'kind' | 'depth' | 'rounds' | 'payload'>): number {
    if (!DelegationPolicy.mayDelegate(parent)) return 0;
    return Math.max(0, DelegationPolicy.limitsOf(parent).rounds - parent.rounds);
  }

  /**
   * 하위 작업 하나의 칸. 받는 쪽은 대표가 맡길 수 있는 에이전트여야 하고, 그 에이전트의 권한으로 할 수 있는 종류여야 한다 (assert).
   * 하위 작업은 위 작업의 목표와 우선순위를 물려받고, 담당은 worker로 정해진다.
   * code는 code 작업에서만 맡긴다: 위 작업의 저장소 · 명령을 물려받고 경로(paths)는 위 작업의 경로 안으로 좁힌다 (CodeScope).
   * 참조(refs)는 위 작업의 참조 가운데 고른 것만 넘긴다 (TaskRefs.handOn)
   */
  static subtask(
    parent: TaskRow,
    parentScope: CodeScope | null,
    manager: Agent,
    worker: Agent | null,
    order: SubtaskOrder,
  ): Omit<TaskNew, 'id' | 'space_id'> {
    const { fields, paths, refs } = order;
    const { kind } = fields;
    const needs = TaskKinds.SCOPES[kind] ?? [];
    DelegationPolicy.assert(manager, worker, kind, TaskKinds.DELEGABLE, needs);
    // 도구를 좁힌 일(코드 칸)은 같은 종류로만 나눈다: 다른 종류로 나누면 하위 작업이 좁히지 않은 도구를 받는다
    if (TaskKinds.toolsOf(parent.kind) !== null && kind !== parent.kind)
      throw new RuleViolation(`이 일은 ${parent.kind} 작업으로만 나눌 수 있어요`).because(
        'narrowed_split',
      );
    DelegationChain.assertNew(parent, worker.id, fields.instruction);
    // 팀원의 일(O5a)은 서버 러너가 하지 않는다: 그 컴퓨터에서 도는 종류만 나눈다
    const runsOn = TaskKinds.runsOnOf(kind, parent.runs_on);
    if (parent.owner_id && runsOn === null)
      throw new RuleViolation('이 일은 서버에서만 돌아서 팀원의 대화에서는 나눌 수 없어요').because(
        'team_server_runner',
      );
    // 모델 상한: 맡기는 일이 쓰는 모델(대화가 정한 것 → 맡기는 에이전트의 설정) 이하에서 (ModelTier)
    // 엔진을 고르면(2026-11-28 TaskEngine) 그 엔진으로 돌고 에이전트의 모델은 넘기지 않는다 (다른 엔진의 이름)
    const engine = TaskEngine.forSubtask(order.engine, worker.tool);
    const model = ModelTier.forSubtask(
      DelegationPolicy.modelOf(parent) || manager.model,
      order.model,
      engine === null ? worker : { tool: engine, model: '' },
    );
    return {
      ...fields,
      agent_id: worker.id,
      payload: {
        delegatedBy: parent.id,
        // 위 작업들의 담당 · 지시 (되돌려 맡기기 막기, DelegationChain)
        chain: DelegationChain.next(parent),
        ...CodeScope.forSubtask(kind, paths, parentScope),
        ...TaskRefs.of(parent.payload).handOn(refs).payload,
        ...(order.deliver ? { deliver: order.deliver } : {}),
        // 지시서 (Moda 2 S4a): 러너가 틀 brief로, 검증은 done_when으로, 출처 검사는 fresh_days로
        ...(order.brief ? { brief: order.brief } : {}),
        // 이 일의 방법 (C4): 러너가 도구를 고른다 (web이면 커넥터를 붙이지 않는다)
        ...(order.route ? { route: order.route } : {}),
        // 설계의 단계 (2026-12-08): 러너가 하위 에이전트에게 무엇을 · 왜 · 목표를 보이고, 단계 검토가 목표에 비춰 본다
        ...DelegationPolicy.stepOf(parent, order),
        // 검증받기 (L2): 끝나면 SubtaskService가 검증 일을 연다 (SubtaskVerify)
        ...(order.verify ? { verify: true } : {}),
        // 작업 폴더 (L1): 같은 컴퓨터에서 도는 나눈 일도 대화의 폴더에서
        ...DelegationPolicy.workDirOf(parent, runsOn),
        // 고른 모델 · 낮춘 모델: JobView가 팀원의 설정 대신 보내고, 이 일이 다시 맡기면 그 상한이 된다
        ...(model || engine
          ? { runtime: { ...(model ? { model } : {}), ...(engine ? { tool: engine } : {}) } }
          : {}),
      },
      priority: parent.priority,
      // 위 작업이 컴퓨터에서 돌면 나눈 일반 일도 같은 컴퓨터에서 (M2)
      runs_on: runsOn,
      parent_id: parent.id,
      depth: parent.depth + 1,
    };
  }

  /** 위 작업의 작업 폴더 (회차는 payload.chat.workDir, 나눈 일은 payload.workDir). 다른 곳에서 돌면 없음 */
  private static workDirOf(parent: TaskRow, runsOn: string | null): { workDir?: string } {
    if (runsOn === null || runsOn !== parent.runs_on) return {};
    return ChatPlace.handed(parent.payload);
  }

  /** 하위 작업이 가리킨 설계의 단계 (payload.step). 설계 밖이면 없음 */
  private static stepOf(parent: TaskRow, order: SubtaskOrder): { step?: Record<string, unknown> } {
    const step = order.step === null ? null : TaskPlan.stepOf(parent.payload, order.step);
    if (!step) return {};
    return {
      step: { n: order.step, role: step.role, what: step.what, why: step.why, goal: step.goal },
    };
  }

  /** 일에 실린 모델 (payload.runtime.model: 대화의 회차 · 모델을 정해 맡긴 하위 작업). 없으면 빈 글 */
  private static modelOf(task: TaskRow): string {
    const runtime = (task.payload as { runtime?: { model?: unknown } } | null)?.runtime;
    return typeof runtime?.model === 'string' ? runtime.model : '';
  }
}
