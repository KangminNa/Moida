import { ChangeSignal, Rule, TableRepository } from '../../platform';
import type { Agent } from '../agent/agent';
import { taskEvents, taskRuns, tasks } from '../task.schema';
import type { TaskRow, TaskRunNew, TaskRunRow, TaskWaitReason } from '../task.tables';
import { type AfterOrderRow, type AfterSiblingRow, SubtaskAfter } from './subtask-after.policy';
import type { VerifyRow } from './subtask-verify.policy';
import { Task } from './task';
import type { ReportProgressInput } from './task.input';
import type { TaskKind } from './task-kinds';
import { TaskStates } from './task-states.policy';

// task.tasks + task_events ↔ Task. 불러오기·잠그기·저장(바뀐 칸만)은 기반이 하고, 여기에는 대기열 SQL과 실행 기록이 있다.
export class TaskRepository extends TableRepository<TaskRow, Task> {
  /** 한 페이지에 대기 · 실행 · 기다림 중인 일은 하나 (DB의 부분 유일 인덱스) */
  /** 작업 기록의 휴지통에 넣을 수 있는 상태 (DB CHECK tasks_trash_finished와 같다) */

  /** 실행 기록이 쌓였다는 신호 (콘솔의 실행 기록 화면이 다시 읽는다) */
  static readonly LOGGED = 'task.event.added';

  protected readonly table = tasks;
  protected readonly noun = '작업';

  protected toEntity(row: TaskRow): Task {
    return Task.restore(row);
  }

  /** 공간을 모르고 잠근다 (에이전트가 이벤트로 받은 작업) */
  async lockById(id: string): Promise<Task | null> {
    return this.findOne({ id }, { lock: true });
  }

  /** 아직 대기열에 있으면 잠근다 (맡을 러너 없이 기다린 일 거두기, TurnBudgetService). 그 사이 빌려 갔으면 null */
  async lockQueued(id: string): Promise<Task | null> {
    return this.findOne({ id, status: Task.QUEUED }, { lock: true });
  }

  /** 공간과 request_id로 한 줄. 없으면 NotFound */
  async findByRequest(spaceId: string, requestId: string): Promise<Task> {
    const found = await this.rows(tasks, { space_id: spaceId, request_id: requestId });
    return this.one(found, this.noun);
  }

  /**
   * 빌려 줄 작업을 잠근다. 다른 러너가 잡은 행은 건너뛰고, 담당이 없거나 일을 받을 수 있는 에이전트(ready)의 일만,
   * 우선순위 → 오래된 순. 멈췄거나 쉬는 에이전트의 일과 맡을 권한이 없는 일은 대기열에 남아 뒤의 일을 막지 않는다.
   * 연결 확인과 웹 로그인은 에이전트가 필요 없어 일을 받을 에이전트가 없어도 빌려 준다.
   * 그 둘은 도구로 거른다 (null이면 거르지 않는다): 연결 확인 · 세션 노트는 testTools(서버의 로그인이 쓸 수 있는 도구),
   * 웹 로그인은 signinTools의 도구만.
   * 브라우저 작업(browse)은 브라우저에 붙어 있다고 알린 러너(browser)에게만, 커넥터 확인(tool_check)은 할 수 있다고 알린 러너에게만
   */
  async lockNext(
    spaceId: string,
    pool: { ready: readonly Agent[]; able: readonly Agent[]; work: readonly string[] },
    limit: number,
    tools: {
      testTools: readonly string[] | null;
      signinTools: readonly string[] | null;
      browser: boolean;
      /** 커넥터 확인(tool_check)을 할 수 있다고 알린 러너인가 */
      connectorCheck: boolean;
      /** 로컬(npm) 커넥터를 띄울 수 있다고 알린 러너인가 (아니면 그 커넥터의 확인은 빼고) */
      localMcp: boolean;
      /** 코드 러너 칸(sandbox 기기)인가. 칸은 SANDBOXED만, 다른 러너는 SANDBOXED가 아닌 일만 */
      sandbox: boolean;
      /** 멈춘 대화의 일 (빌려주지 않는다, ChatPauseRepository.heldTaskIds) */
      held: readonly string[];
      /**
       * Moida 앱 러너의 컴퓨터(허브 id, M2 2026-12-20). 있으면 그 컴퓨터에서 도는 일(runs_on)만.
       * 없으면(서버 러너 · 칸) 서버의 일과, 대상 컴퓨터에 Moda를 돌릴 앱 러너(일 받기 · 엔진 있음)가 없는 일 (옛 앱 · CLI 없음)
       */
      runsOn?: string | null;
      /** 앱 러너의 컴퓨터를 가진 팀원 (O5a). null이면 관리자 */
      owner?: string | null;
    },
  ): Promise<readonly Task[]> {
    const { ready, able, work } = pool;
    const rows = await this.sql<TaskRow[]>`
      SELECT * FROM task.tasks
      WHERE space_id = ${spaceId} AND status = ${Task.QUEUED}
        AND (kind = ANY(${Task.AGENTLESS as string[]}::text[])
          OR (agent_id = ANY(${ready.map((a) => a.id)}::uuid[]) AND payload->'runtime'->>'tool' IS NULL)
          OR (agent_id = ANY(${able.map((a) => a.id)}::uuid[]) AND payload->'runtime'->>'tool' = ANY(${work}::text[]))
          OR (agent_id IS NULL AND ${ready.some((a) => a.lead)}))
        ${this.scoped(able)} ${this.byTool([Task.AI_TEST], tools.testTools)}
        ${this.byTool([Task.AI_SIGNIN], tools.signinTools)}
        ${tools.browser ? this.sql`` : this.sql`AND kind <> ${Task.BROWSE}`}
        ${tools.connectorCheck ? this.sql`` : this.sql`AND kind <> ${Task.TOOL_CHECK}`}
        ${tools.localMcp ? this.sql`` : this.sql`AND NOT (kind = ${Task.TOOL_CHECK} AND coalesce(payload->>'local', '') = 'true')`}
        AND (kind = ANY(${Task.SANDBOXED as string[]}::text[])) = ${tools.sandbox}
        AND id <> ALL(${[...tools.held]}::uuid[])
        ${this.onComputer(tools.runsOn ?? null, tools.owner ?? null)}
      ORDER BY priority DESC, id
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED`;
    return rows.map((r) => this.toEntity(r));
  }

  /** 칸이 일을 빌리는 동안 공간을 잠근다: 두 칸이 동시에 겹치는 code 작업을 가져가지 않게 (트랜잭션이 끝나면 풀림) */
  async lockCodeLeasing(spaceId: string): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.code-lease:${spaceId}`}, 0))`;
  }

  /** 저장소를 쥐고 있는 code 작업: 칸에서 도는 중이거나 PR의 결재를 기다리는 것 (Task.holdsCode) */
  async holdingCode(spaceId: string): Promise<readonly Task[]> {
    const rows = await this.find({
      space_id: spaceId,
      kind: Task.CODE,
      status: [Task.RUNNING, Task.WAITING],
    });
    return rows.filter((t) => t.holdsCode);
  }

  /** 일이 도는 컴퓨터로 거른다 (M2, TaskKinds.runsOnOf). 앱 러너가 끊겨도 일은 기다린다: 서버로 옮기는 것은 사람이 (대화의 target) */
  private onComputer(hubId: string | null, owner: string | null) {
    // 남의 구독으로 돌지 않게 (O5a, 원칙 9): 앱 러너는 그 컴퓨터 주인의 일만, 서버 러너는 관리자의 일만
    if (hubId !== null)
      return this.sql`AND runs_on = ${hubId} AND owner_id IS NOT DISTINCT FROM ${owner}`;
    return this
      .sql`AND owner_id IS NULL AND (runs_on IS NULL OR NOT EXISTS (SELECT 1 FROM task.runners r WHERE
      r.space_id = task.tasks.space_id AND r.hub_id = task.tasks.runs_on AND r.accepting AND cardinality(r.engines) > 0))`;
  }

  /** 에이전트 없는 일의 종류 하나를 payload의 도구로 거른다 */
  private byTool(kinds: readonly string[], tools: readonly string[] | null) {
    return tools === null
      ? this.sql``
      : this
          .sql`AND (kind <> ALL(${kinds as string[]}::text[]) OR payload->>'tool' = ANY(${tools as string[]}::text[]))`;
  }

  /** 지금 도는 에이전트 일의 도구들 (갱신 토큰이 바뀌는 도구를 한 번에 하나만 돌리려고) */
  async runningAgentTools(spaceId: string): Promise<readonly string[]> {
    const rows = await this.sql<{ tool: string }[]>`
      SELECT DISTINCT coalesce(t.payload->'runtime'->>'tool', a.tool) AS tool FROM task.tasks t JOIN task.agents a ON a.id = t.agent_id
      WHERE t.space_id = ${spaceId} AND t.status = ${Task.RUNNING} AND t.owner_id IS NULL`;
    return rows.map((r) => r.tool);
  }

  /** 권한이 필요한 종류는 그 권한을 가진 에이전트의 일이거나, 담당이 없어도 맡을 에이전트가 있을 때만 */
  private scoped(ready: readonly Agent[]) {
    return Object.entries(Task.SCOPES).reduce((found, [kind, needed]) => {
      const able = ready
        .filter((a) => needed.every((scope) => a.scopes.includes(scope)))
        .map((a) => a.id);
      return this.sql`${found} AND (kind <> ${kind} OR agent_id = ANY(${able}::uuid[])
        OR (agent_id IS NULL AND ${able.length > 0}::boolean))`;
    }, this.sql``);
  }

  /** 이 request_id들로 이미 만든 작업 (위임을 다시 보냈을 때) */
  async findByRequests(spaceId: string, requestIds: readonly string[]): Promise<readonly Task[]> {
    return this.find({ space_id: spaceId, request_id: requestIds });
  }

  /** 공간에 request_id가 prefix로 시작하는 끝나지 않은 작업이 있는가 (스케줄의 앞 작업) */
  async hasOpenRequest(spaceId: string, prefix: string): Promise<boolean> {
    return this.exists(tasks, {
      space_id: spaceId,
      request_id: Rule.like(`${prefix}%`),
      status: [Task.QUEUED, Task.RUNNING, Task.WAITING],
    });
  }

  /**
   * 끝난 작업을 만든 요청 (자동화 레시피의 계기 after): 대화 회차면 회차를 보낸 요청(payload.chat.requestId),
   * 아니면 작업의 request_id. 끝나지(done) 않았거나 없으면 null
   */
  async doneRequestOf(spaceId: string, taskId: string): Promise<string | null> {
    const [row] = await this.sql<{ request: string | null }[]>`
      SELECT COALESCE(payload->'chat'->>'requestId', request_id) AS request FROM task.tasks
      WHERE space_id = ${spaceId} AND id = ${taskId} AND status = ${Task.DONE}`;
    return row?.request ?? null;
  }

  /** 공간 안의 작업 하나 (잠그지 않는다). 없으면 null */
  findIn(spaceId: string, id: string): Promise<Task | null> {
    return this.findOne({ space_id: spaceId, id });
  }

  /** 이벤트로 요청한 일을 붙일 위 작업 (TaskParent): 잠가서 읽는다. id가 없거나 없는 작업이면 null */
  async lockParentRow(
    id: string | null,
  ): Promise<Pick<TaskRow, 'id' | 'space_id' | 'status' | 'depth'> | null> {
    if (id === null) return null;
    const [row] = await this.sql<Pick<TaskRow, 'id' | 'space_id' | 'status' | 'depth'>[]>`
      SELECT id, space_id, status, depth FROM task.tasks WHERE id = ${id} FOR UPDATE`;
    return row ?? null;
  }

  /** 이 작업을 맡긴 위 작업의 id. 없으면 null */
  async parentOf(id: string): Promise<string | null> {
    return (await this.row(tasks, { id }, { columns: ['parent_id'] }))?.parent_id ?? null;
  }

  /** 위 작업이 맡긴 하위 작업 전부 (id 순서. 한 번에 맡긴 것끼리는 순서가 정해지지 않는다). 잠그지 않는다 */
  async children(parentId: string): Promise<readonly Task[]> {
    return this.find({ parent_id: parentId }, { order: ['id'] });
  }

  /** 하위 작업의 열쇠 · 상태 · 결과 (순서가 있는 위임 D2: 앞 단계가 끝났는지, 넘길 결과 글) */
  async afterRows(parentId: string): Promise<AfterSiblingRow[]> {
    return this.sql<AfterSiblingRow[]>`
      SELECT id, request_id, status, title, result FROM task.tasks WHERE parent_id = ${parentId}`;
  }

  /** 위 작업에 적어 둔 하위 작업 (D2, payload.afterOrders). 없으면 [] */
  async heldAfter(taskId: string): Promise<AfterOrderRow[]> {
    const [row] = await this.sql<Pick<TaskRow, 'payload'>[]>`
      SELECT payload FROM task.tasks WHERE id = ${taskId}`;
    return SubtaskAfter.held(row?.payload);
  }

  /** 검증 루프(L2)가 읽는 끝난 작업 한 줄 (SubtaskVerify). 없으면 null */
  async verifyRow(taskId: string): Promise<VerifyRow | null> {
    const [row] = await this.sql<VerifyRow[]>`
      SELECT id, agent_id, kind, title, instruction, payload, result, request_id
      FROM task.tasks WHERE id = ${taskId}`;
    return row ?? null;
  }

  /** 끝나지 않은 하위 작업의 수 */
  async openChildren(parentId: string): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*) AS n FROM task.tasks
      WHERE parent_id = ${parentId} AND status IN (${Task.QUEUED}, ${Task.RUNNING}, ${Task.WAITING})`;
    return row?.n ?? 0;
  }

  /**
   * 끝나지 않은 아래 작업(하위의 하위까지)을 잠근다. 위 작업을 취소할 때 함께 취소한다.
   * 위 작업을 먼저 잠근 뒤에 부른다 (위 → 아래 순서. 하위 작업이 끝날 때 깨우는 쪽은 위 작업만 잠근다)
   */
  async lockOpenDescendants(parentId: string, keepApprovals = false): Promise<readonly Task[]> {
    const rows = await this.sql<TaskRow[]>`
      WITH RECURSIVE below AS (
        SELECT id FROM task.tasks WHERE parent_id = ${parentId}
        UNION ALL
        SELECT t.id FROM task.tasks t JOIN below ON t.parent_id = below.id
      )
      SELECT * FROM task.tasks
      WHERE id IN (SELECT id FROM below)
        AND status IN (${Task.QUEUED}, ${Task.RUNNING}, ${Task.WAITING})
        AND (NOT ${keepApprovals} OR wait_reason IS DISTINCT FROM ${Task.WAIT_APPROVAL})
      ORDER BY id
      FOR UPDATE`;
    return rows.map((r) => this.toEntity(r));
  }

  /**
   * 작업이 속한 대화: 위 작업을 따라 맨 위까지 올라가 그 작업의 payload.chat.chatId (대화의 일이 아니면 null).
   * 결재가 결과 카드에 실릴지 정할 때 (2차 2단계)
   */
  async chatOf(taskId: string): Promise<string | null> {
    return (await this.rootOf(taskId))?.chat_id ?? null;
  }

  /** 맨 위 작업 (위 작업을 따라 10단계까지)과 그 대화 */
  private async rootOf(taskId: string): Promise<{ id: string; chat_id: string | null } | null> {
    const [row] = await this.sql<{ id: string; chat_id: string | null }[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, 0 AS step FROM task.tasks WHERE id = ${taskId}
        UNION ALL
        SELECT t.id, t.parent_id, up.step + 1 FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      )
      SELECT root.id, root.payload->'chat'->>'chatId' AS chat_id FROM task.tasks root
      WHERE root.id = (SELECT id FROM up ORDER BY step DESC LIMIT 1)`;
    return row ?? null;
  }

  /**
   * 대화의 끝나지 않은 일(회차 · 덧붙인 말의 답 · 검토와 그 아래 전부)을 잠근다: 위 작업이 먼저 (멈추기 · 카드의 수정 요청 · 반려)
   */
  async lockOpenInChat(
    spaceId: string,
    chatId: string,
    waiting: TaskWaitReason | null = null,
  ): Promise<readonly Task[]> {
    const rows = await this.sql<TaskRow[]>`
      WITH RECURSIVE tree AS (
        SELECT id, 0 AS depth FROM task.tasks
        WHERE space_id = ${spaceId} AND request_id LIKE ${`chat:${chatId}:%`}
        UNION ALL
        SELECT t.id, tree.depth + 1 FROM task.tasks t JOIN tree ON t.parent_id = tree.id
      )
      SELECT t.* FROM task.tasks t JOIN tree ON tree.id = t.id
      WHERE t.status IN (${Task.QUEUED}, ${Task.RUNNING}, ${Task.WAITING})
        AND (${waiting}::text IS NULL OR t.wait_reason = ${waiting})
      ORDER BY tree.depth, t.id
      FOR UPDATE OF t`;
    return rows.map((r) => this.toEntity(r));
  }

  /**
   * 공간과 도구의 웹 로그인 자리를 트랜잭션이 끝날 때까지 잠근다. 동시에 두 번 눌러도 로그인 작업은 하나다
   * (아직 로그인 줄이 없을 수 있어 행 대신 advisory 잠금)
   */
  async lockSigninSlot(spaceId: string, tool: string): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ai_signin:${spaceId}:${tool}`}, 0))`;
  }

  /** 도구의 끝나지 않은 웹 로그인 · 연결 확인 (kind는 Task.AI_SIGNIN · Task.AI_TEST, 도구마다 하나) */
  async findPendingAi(spaceId: string, kind: TaskKind, tool: string): Promise<Task | null> {
    return this.maybeOne(
      await this.sql`
        SELECT * FROM task.tasks
        WHERE space_id = ${spaceId} AND kind = ${kind} AND payload->>'tool' = ${tool}
          AND status IN (${Task.QUEUED}, ${Task.RUNNING})
        ORDER BY id DESC LIMIT 1`,
    );
  }

  /** 커넥터의 끝나지 않은 확인 (tool_check, 2026-11-15 MCP 1단계) */
  async findPendingToolCheck(spaceId: string, toolId: string): Promise<Task | null> {
    return this.maybeOne(
      await this.sql`
        SELECT * FROM task.tasks
        WHERE space_id = ${spaceId} AND kind = ${Task.TOOL_CHECK} AND payload->>'toolId' = ${toolId}
          AND status IN (${Task.QUEUED}, ${Task.RUNNING})
        LIMIT 1`,
    );
  }

  /** 임대가 끝난 진행 중 작업을 임대가 끝난 순서로 잠근다. 다른 쪽이 잡은 줄은 건너뛴다 */
  async lockExpired(now: Date, limit: number): Promise<readonly Task[]> {
    return this.find(
      { status: Task.RUNNING, lease_until: Rule.before(now) },
      { order: ['lease_until'], limit, lock: 'skip' },
    );
  }

  /**
   * 새 작업을 넣는다. 같은 requestId가 이미 있으면 넣지 않고 false (동시에 와도 하나만).
   * 앞의 요청이 아직 커밋 전이면 끝날 때까지 기다렸다가 판단한다.
   */
  async insertOnce(task: Task): Promise<boolean> {
    const [row] = await this.sql<TaskRow[]>`
      INSERT INTO task.tasks ${this.sql(task.unsaved as never)}
      ON CONFLICT (space_id, request_id) DO NOTHING
      RETURNING *`.catch((error: unknown) => {
      throw error;
    });
    if (!row) return false;
    task.saved(row);
    await this.publishEvents(task);
    return true;
  }

  /** 임대만 늘린다. version은 사람이 본 내용을 지키는 값이라 올리지 않는다 (진행 보고가 주인의 취소를 막지 않게) */
  async saveLease(task: Task): Promise<void> {
    const until = task.unsaved.lease_until;
    if (until !== undefined) await this.updateRows(tasks, { lease_until: until }, { id: task.id });
    await this.saveParts(task);
  }

  /**
   * AI CLI가 알린 모델 · CLI 세션 id · 재개했는지를 이 러너의 가장 최근 실행에 한 번씩 남긴다 (이미 있으면 그대로).
   * 실행 기록은 고치지 않는 표라 트리거가 비어 있는 이 세 칸을 채우는 것만 허락한다
   */
  async noteRun(taskId: string, runnerId: string, req: ReportProgressInput): Promise<void> {
    if (req.model === null && req.cliSession === null && req.resumed === null) return;
    await this.sql`
      UPDATE task.task_runs SET model = coalesce(model, ${req.model}),
        cli_session = coalesce(cli_session, ${req.cliSession}),
        resumed = coalesce(resumed, ${req.resumed})
      WHERE (model IS NULL OR cli_session IS NULL OR resumed IS NULL) AND id = (
        SELECT id FROM task.task_runs WHERE task_id = ${taskId} AND runner_id = ${runnerId}
        ORDER BY seq DESC LIMIT 1)`;
  }

  /** 같은 세션 키의 바로 앞 실행 (CLI 세션 재개 판단, RunLineage). run은 이번에 넣은 실행, 기록하지 않는 일이면 null */
  async runBefore(run: TaskRunNew | null): Promise<TaskRunRow | null> {
    if (!run?.lineage) return null;
    const [row] = await this.sql<TaskRunRow[]>`
      SELECT * FROM task.task_runs
      WHERE space_id = ${run.space_id} AND lineage = ${run.lineage} AND id <> ${run.id}
      ORDER BY started_at DESC, id DESC LIMIT 1`;
    return row ?? null;
  }

  /** 쌓인 실행 기록과, 임대했으면 이번 실행의 규칙 판을 남긴다 (추가만) */
  protected override async saveParts(task: Task): Promise<void> {
    const run = task.addedRun;
    if (run) {
      // 작업 줄을 잠근 채라 다른 임대와 겹치지 않는다
      const [last] = await this.sql<{ seq: number | null }[]>`
        SELECT max(seq) AS seq FROM task.task_runs WHERE task_id = ${task.id}`;
      await this.insertRows(taskRuns, { ...run, seq: (last?.seq ?? 0) + 1 });
    }
    const entries = task.addedLog;
    if (entries.length === 0) return;
    await this.insertRows(taskEvents, entries);
    await ChangeSignal.send(this.sql, [
      new ChangeSignal(task.spaceId, TaskRepository.LOGGED, task.id),
    ]);
  }

  /**
   * 끝난 작업을 작업 기록의 휴지통으로 (2026-11-23 일괄 지우기). ids가 null이면 공간의 끝난 작업 모두.
   * 상태를 바꾸지 않는 목록 표시라 version을 올리지 않는다 (진행 보고처럼). 도는 작업은 넘어간다. 넣은 수
   */
  trashFinished(spaceId: string, ids: readonly string[] | null, now: Date): Promise<number> {
    const where = { space_id: spaceId, status: [...TaskStates.FINISHED], deleted_at: null };
    return this.updateRows(
      tasks,
      { deleted_at: now },
      ids === null ? where : { ...where, id: [...ids] },
    );
  }

  /** 작업 기록의 휴지통에서 꺼낸다. 꺼낸 수 */
  restoreTrashed(spaceId: string, ids: readonly string[]): Promise<number> {
    return this.updateRows(
      tasks,
      { deleted_at: null },
      { space_id: spaceId, id: [...ids], deleted_at: Rule.set },
    );
  }
}
