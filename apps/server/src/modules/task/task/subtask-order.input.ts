import { BaseRequest, InvalidRequest, type RequestFields } from '../../platform';
import { AgentRoles } from '../agent/agent-roles';
import type { TaskNew } from '../task.tables';
import { TaskBrief, type TaskBriefPayload } from './task-brief.policy';
import type { TaskRefs } from './task-refs.policy';

/** 대상의 판(target_version) 위쪽 끝 (Postgres integer) */
const VERSION_MAX = 2_147_483_647;

/** delegate_task의 하위 작업 하나. 받는 에이전트와 일의 뜻(종류, 권한)은 Task.subtask가 검사한다 */
export class SubtaskOrder extends BaseRequest {
  /** 모양만 넉넉히 막는다. 개수 · 길이 · 위 작업 안인지는 도메인(CodeScope)이 본다 */
  private static readonly PATHS_SHAPE = 40;
  private static readonly PATH_SHAPE = 1_000;
  private static readonly REFS_SHAPE = 10;
  private static readonly REF_SHAPE = 2_000;
  static readonly DELIVER_MAX = 300;
  static readonly AFTER_MAX = 4;
  /** 이 일의 방법 (C4, 2026-11-27): mcp 공식 MCP만 · web 커넥터 없이. 러너가 payload.route로 도구를 고른다 */
  static readonly ROUTES = ['mcp', 'web'] as const;

  private constructor(
    readonly requestId: string,
    /** 받는 에이전트. 비우면 서버가 덜 바쁜 에이전트를 고른다 (D3, DelegationPolicy.assign → assigned) */
    readonly toAgentId: string | null,
    /** 맡을 역할 에이전트 (agent-roles.json의 열쇠, 2026-11-28). 있으면 to_agent_id보다 먼저 그 역할 에이전트에게 (DelegationPolicy.assign) */
    readonly role: string | null,
    /** MCP 입력은 칸 이름 그대로다. 대상의 판(base_version)만 target_version으로 받는다 */
    readonly fields: Omit<TaskNew, 'id' | 'space_id'>,
    /** code 일의 고칠 수 있는 곳 (위 code 작업의 경로 안). 다른 일에는 없다 */
    readonly paths: readonly string[] | null,
    /** 넘길 참조: 위 작업의 참조 가운데 id나 주소 (TaskRefs.handOn이 고른다) */
    readonly refs: readonly string[] | null,
    /** 받을 것: 하위 작업이 돌려줄 결과의 형식 (D1, 2026-11-17). 하위 작업의 deliver, 위 작업의 subtask_results[].deliver */
    readonly deliver: string | null,
    /** 이 일의 모델 (haiku · sonnet · opus, 맡기는 일의 모델 이하, ModelTier). 없으면 팀원의 설정 */
    readonly model: string | null,
    /** 이 일을 돌릴 엔진 (2026-11-28, engines.json의 이름). 없으면 에이전트의 도구. 지금 돌릴 러너가 있는지는 TaskService가 본다 (TaskEngine) */
    readonly engine: string | null,
    /** 앞 단계 (D2, 2026-11-21): 같은 호출의 앞 하위 작업 request_id. 그것들이 끝나면 서버가 이 일을 시작한다 (SubtaskAfter) */
    readonly after: readonly string[],
    /** 이 일의 방법 (ROUTES). 없으면 순서대로 (공식 MCP → 사이트 도구 → read_url → 브라우저) */
    readonly route: string | null,
    /** 검증받기 (L2, 2026-11-27): 끝나면 다른 에이전트가 검증하고 고칠 것이 있으면 다시 (SubtaskVerify) */
    readonly verify: boolean,
    /** 지시서 (Moda 2 S4a): goal · done_when · must_not · tools · fresh_days, 모두 선택 (TaskBrief) */
    readonly brief: TaskBriefPayload | null,
    /** 이 일이 속한 일감 (P3, docs/운영.md 13.3): payload.work_item_id. 없으면 위 작업의 일감을 물려받는다 */
    readonly workItemId: string | null,
    /** 이 일이 일할 작업장의 작업 (G3 2026-12-06): payload.room_id. 없으면 위 작업 · 대화의 작업을 물려받는다 (TaskRoomQuery.roomOf) */
    readonly roomId: string | null,
    /** 설계의 단계 번호 (2026-12-08 설계 먼저, 1부터): 맨 위 일은 꼭 (DelegationPolicy.assertDesigned) */
    readonly step: number | null,
    /** 받은 모양 그대로 (after가 있으면 위 작업에 적어 두었다가 그대로 다시 읽는다, SubtaskOrder.saved) */
    readonly raw: Readonly<Record<string, unknown>>,
  ) {
    super();
  }

  /** 서버가 고른 에이전트를 적은 하위 작업 (받은 모양에도 적어 앞 단계 뒤에 만들 때 같은 에이전트) */
  assigned(agentId: string): SubtaskOrder {
    return SubtaskOrder.saved({ ...this.raw, to_agent_id: agentId });
  }

  /**
   * 이 화면 (B3, 2026-12-05): 대상 없이 맡긴 browse 일이고 위 작업에 이 화면 참조가 있으면
   * 그 사이트(browser_site)의 일로 채우고 이 화면 참조를 넘긴다 (handOn이 사이트 id로 고른다). 아니면 그대로
   */
  onScreen(refs: TaskRefs): SubtaskOrder {
    const target = refs.screenTarget(String(this.fields.kind ?? ''), this.fields.target_kind);
    if (target === null) return this;
    const picked = Array.isArray(this.raw.refs) ? (this.raw.refs as unknown[]) : [];
    return SubtaskOrder.saved({
      ...this.raw,
      ...target,
      refs: picked.includes(target.target_id) ? picked : [...picked, target.target_id],
    });
  }

  /**
   * 이 화면 참조로도 채우지 못한 browse 일은 그 일의 작업(브라우저 작업, C)의 사이트로.
   * 사이트가 없거나 대상을 고른 일은 그대로 (그 뒤 TaskKinds.assertTarget이 본다)
   */
  onRoomSite(siteId: string | null): SubtaskOrder {
    if (siteId === null || this.fields.kind !== 'browse' || this.fields.target_kind) return this;
    return SubtaskOrder.saved({ ...this.raw, target_kind: 'browser_site', target_id: siteId });
  }

  /**
   * 설계의 단계를 가리킨 하위 작업 (2026-12-08 설계 먼저): 완료 조건을 비웠으면 그 단계의 목표로,
   * 코드가 아닌 일은 verify를 비웠으면 단계 검토(검토자 에이전트가 목표에 비춰 본다)를 켠다. 코드는 PR 검토가 대신한다
   */
  forStep(goal: readonly string[] | null): SubtaskOrder {
    if (goal === null) return this;
    const raw = this.raw;
    return SubtaskOrder.saved({
      ...raw,
      ...(raw.done_when === undefined && goal.length > 0 ? { done_when: [...goal] } : {}),
      ...(raw.verify === undefined && this.fields.kind !== 'code' ? { verify: true } : {}),
    });
  }

  /** 설계서 · 완료 조건 검사(P8, WorkItemSpecQuery.assertDelegable)가 보는 것: 종류 · 지시서 · 고른 일감 */
  specOrder(): { kind: string; brief: TaskBriefPayload | null; workItemId: string | null } {
    return { kind: String(this.fields.kind), brief: this.brief, workItemId: this.workItemId };
  }

  /** 위 작업에 적어 둔 하위 작업을 다시 읽는다 (앞 단계가 끝났을 때) */
  static saved(raw: unknown): SubtaskOrder {
    return BaseRequest.read({ order: raw }, (f) => SubtaskOrder.from(f.nested('order'), raw));
  }

  static from(f: RequestFields, raw: unknown): SubtaskOrder {
    const targetKind = f.optionalText('target_kind', 40);
    return new SubtaskOrder(
      f.text('request_id', 200),
      f.optionalText('to_agent_id', 36) === null ? null : f.uuid('to_agent_id'),
      SubtaskOrder.roleOf(f.optionalText('role', 40)),
      {
        kind: f.optionalText('kind', 100) ?? 'general',
        title: f.text('title', 200),
        instruction: f.text('instruction', 20_000),
        target_kind: targetKind,
        target_id: targetKind === null ? null : f.uuid('target_id'),
        base_version:
          targetKind === null ? null : f.optionalInteger('target_version', 0, VERSION_MAX),
      },
      f.optionalTextList('paths', SubtaskOrder.PATHS_SHAPE, SubtaskOrder.PATH_SHAPE),
      f.optionalTextList('refs', SubtaskOrder.REFS_SHAPE, SubtaskOrder.REF_SHAPE),
      f.optionalText('deliver', SubtaskOrder.DELIVER_MAX),
      f.optionalText('model', 20),
      f.optionalText('engine', 20),
      f.optionalTextList('after', SubtaskOrder.AFTER_MAX, 200) ?? [],
      SubtaskOrder.routeOf(f.optionalText('route', 10)),
      (raw as { verify?: unknown } | null)?.verify === undefined ? false : f.boolean('verify'),
      TaskBrief.read(f),
      f.optionalText('work_item_id', 36) === null ? null : f.uuid('work_item_id'),
      f.optionalText('room_id', 36) === null ? null : f.uuid('room_id'),
      f.optionalInteger('step', 1, 99),
      (raw ?? {}) as Record<string, unknown>,
    );
  }

  private static roleOf(role: string | null): string | null {
    if (role !== null && !AgentRoles.KEYS.includes(role))
      throw new InvalidRequest(new Map([['role', `${AgentRoles.KEYS.join(' · ')} 중 하나예요`]]));
    return role;
  }

  private static routeOf(route: string | null): string | null {
    if (route !== null && !(SubtaskOrder.ROUTES as readonly string[]).includes(route))
      throw new InvalidRequest(
        new Map([['route', `${SubtaskOrder.ROUTES.join(' · ')} 중 하나예요`]]),
      );
    return route;
  }
}
