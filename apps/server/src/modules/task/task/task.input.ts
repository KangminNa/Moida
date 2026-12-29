import { BaseRequest, type RequestFields, type Unchecked } from '../../platform';
import { Decision } from '../decision/decision';
import type { PlanUsageRow, TaskNew } from '../task.tables';
import { PlanUsage } from '../usage/plan-usage';
import { ReportedRunUsage } from '../usage/run-usage.input';
import { SubtaskOrder } from './subtask-order.input';
import { SubtaskWait } from './subtask-wait.policy';

// 작업 입력의 모양. REST(콘솔)는 camelCase, MCP(러너)는 다른 도구처럼 snake_case로 받는다.

const VERSION_MAX = 2_147_483_647;
const PRIORITY_MAX = 1000;

/**
 * 작업 하나를 만드는 입력. 콘솔(POST /api/tasks)은 requestId · instruction · agentId?를 보내고,
 * 일 요청 이벤트(task.task.requested)는 종류, 제목, 대상까지 적는다.
 * 만들 때만 받는 칸이라 하나씩 읽는다 (제목은 지시에서 정하고, 빠지면 기본값이 들어간다).
 */
export class CreateTaskInput extends BaseRequest {
  private static readonly GENERAL = 'general';
  private static readonly TITLE_MAX = 200;

  private constructor(
    readonly requestId: string,
    readonly fields: Omit<TaskNew, 'id' | 'space_id'>,
    /** 이 일을 요청한 작업 (일 요청 이벤트의 parentId, TaskParent 2026-12-07). 콘솔은 늘 null */
    readonly parentId: string | null = null,
    /**
     * 요청한 작업이 이 일을 기다리는가 (일 요청 이벤트의 parentWaits, 플러그인 API 0.34 2026-12-07): 붙이면서
     * 돌고 있던 위 작업을 waiting(subtasks)으로. 에이전트가 도구로 연 일(code_analyze)이 끝나면 그 에이전트가 깨어 결과를 받는다
     */
    readonly parentWaits = false,
  ) {
    super();
  }

  /** 일 요청 이벤트(task.task.requested): from에 요청한 작업(parentId)을 더한다 */
  static requested(raw: unknown): CreateTaskInput {
    const req = CreateTaskInput.from(raw);
    const parentId = BaseRequest.read(raw, (f) => CreateTaskInput.optionalUuid(f, raw, 'parentId'));
    const waits = (raw as { parentWaits?: unknown } | null)?.parentWaits === true;
    return new CreateTaskInput(req.requestId, req.fields, parentId, parentId !== null && waits);
  }

  static from(raw: unknown): CreateTaskInput {
    return BaseRequest.read(raw, (f) => {
      const instruction = f.optionalText('instruction', 20_000) ?? '';
      return new CreateTaskInput(f.requestId(), {
        agent_id: CreateTaskInput.optionalUuid(f, raw, 'agentId'),
        kind: f.optionalText('kind', 100) ?? CreateTaskInput.GENERAL,
        title: CreateTaskInput.titleOf(f, instruction),
        instruction,
        payload: { ...f.optionalRecord('payload') },
        target_kind: f.optionalText('targetKind', 40),
        target_id: CreateTaskInput.optionalUuid(f, raw, 'targetId'),
        base_version: f.optionalInteger('baseVersion', 0, VERSION_MAX),
        priority: f.optionalInteger('priority', -PRIORITY_MAX, PRIORITY_MAX) ?? 0,
      });
    });
  }

  /** 제목이 없으면 지시의 첫 줄. 둘 다 없으면 시킬 일이 없다 */
  private static titleOf(f: RequestFields, instruction: string): string {
    const firstLine = instruction
      .split('\n')
      .find((line) => line.trim())
      ?.trim();
    return (
      f.optionalText('title', CreateTaskInput.TITLE_MAX) ??
      firstLine?.slice(0, CreateTaskInput.TITLE_MAX) ??
      f.text('title', CreateTaskInput.TITLE_MAX)
    );
  }

  private static optionalUuid(f: RequestFields, raw: unknown, name: string): string | null {
    const value = (raw as Record<string, unknown> | null | undefined)?.[name];
    return value === undefined || value === null ? null : f.uuid(name);
  }
}

/** GET /api/tasks: ?status= · ?cursor= */
export class ListTasksInput extends BaseRequest {
  private constructor(
    readonly status: string | null,
    /** 앞 응답의 next */
    readonly cursor: string | null,
    /** 작업 기록의 휴지통만 (2026-11-23) */
    readonly trash = false,
  ) {
    super();
  }

  static from(raw: unknown): ListTasksInput {
    const query = raw as Record<string, unknown>;
    return BaseRequest.read(
      raw,
      (f) =>
        new ListTasksInput(
          f.optionalText('status', 20),
          query.cursor ? f.uuid('cursor') : null,
          query.trash === '1',
        ),
    );
  }
}

/** 작업 id */
export class TaskIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): TaskIdInput {
    return BaseRequest.read({ id }, (f) => new TaskIdInput(f.uuid('id')));
  }
}

/** next_jobs */
export class NextJobsInput extends BaseRequest {
  static readonly WAIT_MAX = 25;
  static readonly LIMIT_MAX = 10;

  static readonly TOOLS_MAX = 10;
  static readonly BUILD_MAX = 80;

  private constructor(
    readonly waitSeconds: number,
    readonly limit: number,
    /** 실행할 수 있는 AI CLI. null이면 거르지 않는다 (알리기 전의 러너) */
    readonly tools: readonly string[] | null,
    /** 웹 로그인을 대신 돌릴 수 있는 CLI. null이면 거르지 않는다 */
    readonly signinTools: readonly string[] | null,
    /** 러너가 스스로 가진 로그인 (주인 컴퓨터의 환경 변수 등) */
    readonly ownLogins: readonly string[],
    /** 서버 브라우저에 붙어 있는가. 알리지 않으면 false: 브라우저 작업은 알린 러너에게만 */
    readonly browser: boolean,
    /** 러너의 빌드 (지시문 틀의 판). 실행 기록에 남긴다 */
    readonly runnerBuild: string | null,
    /** 도구마다 CLI 버전 (claude → "2.1.302 (Claude Code)"). 실행 기록에 남긴다 */
    readonly cliVersions: ReadonlyMap<string, string>,
    /** 커넥터 확인(tool_check)을 할 수 있는가. 알리지 않으면 false: 옛 러너가 확인 일을 AI로 돌리지 않게 (2026-11-15) */
    readonly connectorCheck: boolean,
    /** 로컬(npm) 커넥터를 띄울 수 있는가 (내 컴퓨터 러너만 알린다, 검색 S8 (a)). 아니면 그 커넥터의 확인을 빌리지 않는다 */
    readonly localMcp: boolean,
    /** 도는 도중에 온 말을 AI에게 줄 수 있는 엔진 (2026-12-29). 알리지 않으면 없음: 그 말은 따로 답한다 */
    readonly hears: readonly string[],
  ) {
    super();
  }

  /** 그 엔진으로 도는 실행의 기록에 남길 것 (RunRecord) */
  runBy(engine: string) {
    const cli = this.cliVersions.get(engine) ?? null;
    return { build: this.runnerBuild, cli, hears: this.hears.includes(engine) };
  }

  /** 빌릴 일을 거르는 러너의 능력 (TaskRepository.lockNext) */
  get leaseFilter() {
    return {
      signinTools: this.signinTools,
      browser: this.browser,
      connectorCheck: this.connectorCheck,
      localMcp: this.localMcp,
    };
  }

  static from(raw: unknown): NextJobsInput {
    const told = (name: string) =>
      (raw as Record<string, unknown> | null | undefined)?.[name] !== undefined;
    return BaseRequest.read(
      raw,
      (f) =>
        new NextJobsInput(
          f.optionalInteger('wait_seconds', 0, NextJobsInput.WAIT_MAX) ?? 0,
          f.optionalInteger('limit', 1, NextJobsInput.LIMIT_MAX) ?? 1,
          f.optionalTextList('tools', NextJobsInput.TOOLS_MAX, 40),
          f.optionalTextList('signin_tools', NextJobsInput.TOOLS_MAX, 40),
          f.optionalTextList('own_logins', NextJobsInput.TOOLS_MAX, 40) ?? [],
          told('browser') ? f.boolean('browser') : false,
          f.optionalText('runner_build', NextJobsInput.BUILD_MAX),
          f.textMap('cli_versions', NextJobsInput.BUILD_MAX),
          told('connector_check') ? f.boolean('connector_check') : false,
          told('local_mcp') ? f.boolean('local_mcp') : false,
          f.optionalTextList('hears', NextJobsInput.TOOLS_MAX, 40) ?? [],
        ),
    );
  }
}

/** report_progress의 기록 한 줄 */
export class ReportedEvent extends BaseRequest {
  private constructor(
    readonly kind: string,
    readonly body: string,
    readonly tokens: number,
  ) {
    super();
  }

  static from(f: RequestFields): ReportedEvent {
    return new ReportedEvent(
      f.text('kind', 20),
      f.optionalText('body', 20_000) ?? '',
      f.optionalInteger('tokens', 0, VERSION_MAX) ?? 0,
    );
  }
}

/** report_progress의 구독 사용률 창 하나. 어느 창을 저장할지는 도메인이 정한다 (PlanUsage) */
export class ReportedPlanUsage extends BaseRequest {
  private constructor(
    /** period는 API의 window다 (Postgres 예약어라 칸 이름이 다르다) */
    readonly fields: Pick<Unchecked<PlanUsageRow>, 'period' | 'percent' | 'resets_at' | 'status'>,
  ) {
    super();
  }

  static from(f: RequestFields): ReportedPlanUsage {
    const resetsAt = f.optionalDate('resets_at');
    if (resetsAt === null) f.reject('resets_at', 'ISO 8601 날짜여야 해요');
    return new ReportedPlanUsage({
      period: f.text('window', 40),
      percent: f.integer('percent', 0, PlanUsage.PERCENT_MAX),
      resets_at: resetsAt ?? new Date(0),
      status: f.optionalText('status', 40),
    });
  }
}

/**
 * report_progress. 기록을 모아 보내고, 남길 기록이 없으면 events를 비워 임대만 늘린다.
 * request_id를 주면 같은 보고가 두 번 와도 토큰을 두 번 세지 않는다.
 * plan_usage는 러너가 본 구독 사용률이다. 없어도 된다.
 */
export class ReportProgressInput extends BaseRequest {
  static readonly EVENTS_MAX = 100;
  static readonly PLAN_USAGE_MAX = 10;
  static readonly MODEL_MAX = 120;
  static readonly CLI_SESSION_MAX = 120;

  private constructor(
    readonly taskId: string,
    readonly requestId: string | null,
    readonly events: readonly ReportedEvent[],
    readonly planUsage: readonly ReportedPlanUsage[],
    /** AI CLI가 알린 모델. 이 실행의 기록에 한 번 남긴다 */
    readonly model: string | null,
    /** AI CLI의 세션 id와 그 세션을 재개했는지 (CLI 세션 재개, 2026-11-17). 첫 보고에 한 번, 실행의 기록에 한 번 남긴다 */
    readonly cliSession: string | null,
    readonly resumed: boolean | null,
    /** 이 실행에서 지금까지 쓴 토큰의 쪼갠 합 · CLI 비용 (2026-12-01). 옛 러너는 보내지 않는다 */
    readonly runUsage: ReportedRunUsage | null,
    /** 어느 실행의 보고인가 (next_jobs의 run_id, 2026-12-24). 옛 러너는 보내지 않는다 */
    readonly runId: string | null,
    /** 시작할 때 작업 폴더의 커밋. git 저장소의 폴더에서 일할 때만, 이 실행의 기록에 한 번 남긴다 */
    readonly workFrom: string | null,
    /** AI가 끝났을 때의 커밋. 제출하지 않고 끝난 실행이 마지막 보고에 싣는다 */
    readonly workTo: string | null,
    /** AI가 읽은 말의 번호 (답의 say에서 받은 n) */
    readonly heard: readonly number[],
  ) {
    super();
  }

  get tokens(): number {
    return this.events.reduce((sum, e) => sum + e.tokens, 0);
  }

  static from(raw: unknown): ReportProgressInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new ReportProgressInput(
          f.uuid('task_id'),
          f.optionalRequestId('request_id'),
          f.nestedList('events', ReportProgressInput.EVENTS_MAX).map((e) => ReportedEvent.from(e)),
          ReportProgressInput.planUsageOf(raw, f),
          f.optionalText('model', ReportProgressInput.MODEL_MAX),
          f.optionalText('cli_session', ReportProgressInput.CLI_SESSION_MAX),
          ReportProgressInput.resumedOf(raw, f),
          ReportProgressInput.runUsageOf(raw, f),
          f.optionalUuid('run_id'),
          f.optionalCommit('work_from'),
          f.optionalCommit('work_to'),
          f.optionalNestedList('heard', ReportProgressInput.EVENTS_MAX).map((h) => h.version('n')),
        ),
    );
  }

  private static runUsageOf(raw: unknown, f: RequestFields): ReportedRunUsage | null {
    const value = (raw as Record<string, unknown> | null | undefined)?.run_usage;
    if (value === undefined || value === null) return null;
    return ReportedRunUsage.from(f.nested('run_usage'), value);
  }

  private static resumedOf(raw: unknown, f: RequestFields): boolean | null {
    const value = (raw as Record<string, unknown> | null | undefined)?.resumed;
    return value === undefined || value === null ? null : f.boolean('resumed');
  }

  private static planUsageOf(raw: unknown, f: RequestFields): readonly ReportedPlanUsage[] {
    const value = (raw as Record<string, unknown> | null | undefined)?.plan_usage;
    if (value === undefined || value === null) return [];
    return f
      .nestedList('plan_usage', ReportProgressInput.PLAN_USAGE_MAX)
      .map((p) => ReportedPlanUsage.from(p));
  }
}

/** release_job. 왜 돌려주는지는 실행 기록에 남는다 */
export class ReleaseJobInput extends BaseRequest {
  private constructor(
    readonly taskId: string,
    readonly reason: string,
    /** 어느 실행이 돌려주는가 (next_jobs의 run_id). 옛 러너는 보내지 않는다 */
    readonly runId: string | null,
  ) {
    super();
  }

  static from(raw: unknown): ReleaseJobInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new ReleaseJobInput(f.uuid('task_id'), f.text('reason', 1000), f.optionalUuid('run_id')),
    );
  }
}

/**
 * split. 어느 작업 · 어느 에이전트인지는 작업 토큰에서 나온다.
 * 몇 개까지 맡길 수 있는지는 한도라 도메인(Task.assertCanDelegate)이 정하고, 여기서는 모양만 넉넉히 막는다.
 */
export class DelegateTaskInput extends BaseRequest {
  private static readonly SHAPE_MAX = 20;

  private constructor(
    readonly subtasks: readonly SubtaskOrder[],
    /** 기다리는 기한(분, 팀원 기다리기). 없으면 맡긴 일의 종류로 (SubtaskWait.until) */
    readonly waitMinutes: number | null,
    /** 판단 기록의 까닭 코드 · 설명 (2026-12-09, 없으면 unstated) */
    readonly whyCode: string | null,
    readonly why: string | null,
  ) {
    super();
  }

  /** 받은 하위 작업 하나의 모양 그대로 (SubtaskOrder.raw) */
  private static itemOf(raw: unknown, i: number): unknown {
    const list = (raw as { subtasks?: unknown } | null)?.subtasks;
    return Array.isArray(list) ? list[i] : null;
  }

  static from(raw: unknown): DelegateTaskInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new DelegateTaskInput(
          f
            .nestedList('subtasks', DelegateTaskInput.SHAPE_MAX)
            .map((s, i) => SubtaskOrder.from(s, DelegateTaskInput.itemOf(raw, i))),
          f.optionalInteger('wait_minutes', 1, SubtaskWait.MINUTES_MAX),
          f.optionalText('why_code', Decision.CODE_MAX),
          f.optionalText('why', Decision.REASON_MAX),
        ),
    );
  }
}

/**
 * 작업 기록의 휴지통 (2026-11-23 일괄 지우기). POST /api/tasks/trash { ids } 또는 { finished: true }(끝난 작업 모두),
 * POST /api/tasks/restore { ids }. 한 번에 200개까지
 */
export class TaskTrashInput extends BaseRequest {
  static readonly MAX = 200;
  private static readonly UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  private constructor(
    /** 고른 작업. null이면 공간의 끝난 작업 모두 (finished) */
    readonly ids: readonly string[] | null,
  ) {
    super();
  }

  static from(raw: unknown, allowAll = true): TaskTrashInput {
    const all = (raw as { finished?: unknown } | null)?.finished === true;
    return BaseRequest.read(raw, (f) => {
      if (all && allowAll) return new TaskTrashInput(null);
      const ids = f.optionalTextList('ids', TaskTrashInput.MAX, 36) ?? [];
      if (ids.length === 0) f.reject('ids', '고른 작업이 없어요');
      if (ids.some((id) => !TaskTrashInput.UUID.test(id)))
        f.reject('ids', '작업 id 모양이 아니에요');
      return new TaskTrashInput([...new Set(ids)]);
    });
  }
}
