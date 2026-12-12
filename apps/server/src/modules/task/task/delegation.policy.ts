import { Actor, Forbidden, RuleViolation } from '../../platform';
import type { Agent } from '../agent/agent';
import { AgentRoles } from '../agent/agent-roles';
import { ModelTier } from '../agent/model-tier.policy';
import { TurnBrief } from '../chat/turn-brief.policy';
import { OutsideRoute } from '../outside-agent/outside-route.policy';
import type { TaskNew, TaskRow } from '../task.tables';
import { CodeScope } from './code-scope';
import { DelegationChain } from './delegation-chain.policy';
import type { SubtaskOrder } from './subtask-order.input';
import { SubtaskWait } from './subtask-wait.policy';
import { TaskEngine } from './task-engine.policy';
import { TaskKinds } from './task-kinds';
import { TaskPlan } from './task-plan.policy';
import { TaskRefs } from './task-refs.policy';

// 위임 하나의 판단 (Task.assertCanDelegate · subtask가 부른다): 한도와 하위 작업의 모양. 받는 쪽 · 종류는 코드가 막고 LLM에게 맡기지 않는다.
// 팀 없는 같은 에이전트 (2026-11-21, 사용자 결정 "비공개도 그냥 읽어"): 에이전트는 모두 같은 권한이다.
// 에이전트도 맡긴다 (2026-11-28, 사용자 "일이 또 필요하면 에이전트를 사용할 수 있도록"): 위임받은 일(깊이 1 이상)은 더 작은 한도(NESTED)로,
// 자기 자신 · 대표에게는 맡기지 않고(Agent.manages), 같은 일을 되돌려 맡기거나 받은 지시를 통째로 넘기지 않는다(DelegationChain).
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
   * 위임은 Moda → 역할 에이전트 한 층 (2026-12-08 설계 먼저): 맡은 일은 다시 맡기지 않는다. 코드 일만 경로를 나눠 한 번 더 (CodeScope)
   */
  static mayDelegate(task: Pick<TaskRow, 'kind' | 'depth' | 'payload'>): boolean {
    const p = (task.payload ?? {}) as { verifyOf?: unknown; chat?: { review?: unknown } };
    return (
      task.depth < DelegationPolicy.DEPTH_MAX &&
      (task.depth === 0 || task.kind === 'code') &&
      TaskKinds.toolsOf(task.kind) === null &&
      p.verifyOf === undefined &&
      p.chat?.review !== true
    );
  }

  /** 이 권한을 가진 에이전트에게 맡길 수 있는 일의 종류 (팀원 정보의 kinds). outside는 바깥 에이전트에게만 (O1) */
  static kindsFor(scopes: readonly string[]): readonly string[] {
    return TaskKinds.DELEGABLE.filter(
      (kind) =>
        kind !== OutsideRoute.KIND &&
        (TaskKinds.SCOPES[kind] ?? []).every((scope) => scopes.includes(scope)),
    );
  }

  /**
   * 맡기는 쪽은 대표, 받는 쪽은 지우지 않은 에이전트(Agent.manages), 종류는 위임할 수 있는 것(delegable),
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
      throw new Forbidden(Actor.AGENT, '자기 자신 · 대표 · 지운 에이전트에게는 맡기지 않아요');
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
      throw new RuleViolation(
        '맡은 일은 다시 맡기지 않아요. 직접 하거나 결과로 Moda에게 알려 주세요',
      );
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
        '먼저 set_plan으로 설계를 정해요: 왜 · 단계마다 누가 · 무엇을 · 왜 · 목표',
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
   * 하위 작업에 에이전트를 고른다 (D3 2026-11-28, 역할 에이전트 2026-11-28). 순서:
   * 역할(role)을 골랐으면 그 역할 에이전트(그 역할이 받는 종류여야 한다) → 담당(to_agent_id)을 정했으면 그대로 →
   * 그 종류를 받는 역할 에이전트(AgentRoles.forKind) 가운데 → 그래도 없으면 맡을 수 있는 에이전트 모두 가운데.
   * 고르는 기준은 대표가 맡길 수 있고(Agent.manages) 멈추지 않았으며 그 일의 권한을 가진 에이전트 가운데 지금 쥔 일
   * (대기 · 실행, loads)이 가장 적은 쪽, 같으면 목록 순서. 한 번의 호출에서 먼저 맡긴 것도 센다. 고를 에이전트가 없으면 RuleViolation
   */
  static assign(
    manager: Agent,
    org: readonly Agent[],
    loads: ReadonlyMap<string, number>,
    orders: readonly SubtaskOrder[],
  ): SubtaskOrder[] {
    const load = new Map(loads);
    const busy = (id: string) => load.get(id) ?? 0;
    const least = (agents: readonly Agent[]) =>
      agents.reduce<Agent | null>(
        (best, a) => (best && busy(best.id) <= busy(a.id) ? best : a),
        null,
      )?.id;
    return orders.map((order) => {
      const kind = order.fields.kind ?? 'general';
      const needs = TaskKinds.SCOPES[kind] ?? [];
      const able = org
        .filter((a) => manager.manages(a) && !a.paused)
        .filter((a) => needs.every((scope) => a.scopes.includes(scope)));
      const fits = AgentRoles.forKind(kind).map((r) => r.key);
      const pick =
        DelegationPolicy.roleAgent(manager, org, order.role, kind) ??
        order.toAgentId ??
        least(able.filter((a) => a.preset !== null && fits.includes(a.preset))) ??
        least(able);
      if (!pick)
        throw new RuleViolation(
          '맡을 수 있는 에이전트가 없어요 (에이전트 메뉴에서 멈춘 에이전트를 켜요)',
        );
      load.set(pick, busy(pick) + 1);
      return pick === order.toAgentId ? order : order.assigned(pick);
    });
  }

  /** 대표가 고른 역할의 에이전트. 역할이 없으면 null, 그 역할이 받지 않는 종류이거나 에이전트가 없으면 RuleViolation */
  private static roleAgent(
    manager: Agent,
    org: readonly Agent[],
    role: string | null,
    kind: string,
  ): string | null {
    const def = AgentRoles.find(role);
    if (!def) return null;
    if (def.key === manager.preset)
      throw new RuleViolation(
        `자기 역할(${def.name})에는 맡기지 않아요. 다른 역할에 맡기거나 직접 해요`,
      );
    AgentRoles.assertTakes(def, kind);
    const agent = org.find((a) => a.preset === def.key && manager.manages(a));
    if (!agent)
      throw new RuleViolation(`${def.name} 에이전트가 아직 없어요 (서버를 다시 켜면 생겨요)`);
    return agent.id;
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
    DelegationChain.assertNew(parent, worker.id, fields.instruction);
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
        // 일감 (P3): 고른 일감, 없으면 위 작업의 일감 (단계마다 맡긴 일이 일감을 가리킨다)
        ...DelegationPolicy.workItemOf(parent, order),
        // 작업장의 작업 (G3): 고르면 그 작업의 도구(room · room_design_* …)가 이 일에 열린다. 없으면 위로 올라가 찾는다
        ...(order.roomId ? { room_id: order.roomId } : {}),
        // 고른 모델 · 낮춘 모델: JobView가 팀원의 설정 대신 보내고, 이 일이 다시 맡기면 그 상한이 된다
        ...(model || engine
          ? { runtime: { ...(model ? { model } : {}), ...(engine ? { tool: engine } : {}) } }
          : {}),
      },
      priority: parent.priority,
      parent_id: parent.id,
      depth: parent.depth + 1,
    };
  }

  /** 하위 작업이 가리킨 설계의 단계 (payload.step). 설계 밖이면 없음 */
  private static stepOf(parent: TaskRow, order: SubtaskOrder): { step?: Record<string, unknown> } {
    const step = order.step === null ? null : TaskPlan.stepOf(parent.payload, order.step);
    if (!step) return {};
    return {
      step: { n: order.step, role: step.role, what: step.what, why: step.why, goal: step.goal },
    };
  }

  /** 하위 작업의 일감: 고른 것, 없으면 위 작업의 것 (payload.work_item_id) */
  private static workItemOf(parent: TaskRow, order: SubtaskOrder): { work_item_id?: string } {
    const inherited = (parent.payload as { work_item_id?: unknown } | null)?.work_item_id;
    const id = order.workItemId ?? (typeof inherited === 'string' ? inherited : null);
    return id === null ? {} : { work_item_id: id };
  }

  /** 일에 실린 모델 (payload.runtime.model: 대화의 회차 · 모델을 정해 맡긴 하위 작업). 없으면 빈 글 */
  private static modelOf(task: TaskRow): string {
    const runtime = (task.payload as { runtime?: { model?: unknown } } | null)?.runtime;
    return typeof runtime?.model === 'string' ? runtime.model : '';
  }
}
