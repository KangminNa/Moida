import { TableRepository } from '../../platform';
import { ChatRequest } from '../chat/chat-request.policy';
import { Task } from '../task/task';
import { projectRunChecks, projectRuns } from '../task.schema';
import type { ProjectRunCheckNew, ProjectRunRow, WorkItemRow } from '../task.tables';
import { ProjectRun } from './project-run';
import type { RunCodeCheck } from './run-criteria.policy';

/** 실행 안의 끝난 코드 작업 하나의 검사 · 올린 파일 (result.checks · result.files, 러너가 보낸 것) */
export interface RunCodeResult {
  readonly checks: readonly RunCodeCheck[];
  readonly files: readonly string[];
}

// task.project_runs ↔ ProjectRun (2026-12-11 끝까지 모드). 회차마다 따진 기록(task.project_run_checks, 추가만)을 함께 쌓는다.
// 잠그는 순서: 대화 → 끝까지 모드 → 작업 (ChatResultService가 대화를 먼저 잠그고 부른다)
export class ProjectRunRepository extends TableRepository<ProjectRunRow, ProjectRun> {
  protected readonly table = projectRuns;
  protected readonly noun = '끝까지 모드';

  protected toEntity(row: ProjectRunRow): ProjectRun {
    return ProjectRun.restore(row);
  }

  /** 프로젝트 하나의 시작을 줄 세운다 (도는 것은 하나, 트랜잭션이 끝나면 풀린다) */
  async lockProject(projectId: string): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.project_runs:${projectId}`}, 0))`;
  }

  /** 같은 공간의 같은 requestId (다시 보낸 시작) */
  sent(spaceId: string, requestId: string): Promise<ProjectRun | null> {
    return this.findOne({ space_id: spaceId, request_id: requestId });
  }

  /** 그 프로젝트의 끝나지 않은 것 (하나뿐) */
  async openOf(projectId: string): Promise<ProjectRun | null> {
    const [row] = await this.sql<ProjectRunRow[]>`
      SELECT * FROM task.project_runs
      WHERE project_id = ${projectId} AND status IN ('running', 'waiting_human')`;
    return row ? this.toEntity(row) : null;
  }

  /** 그 대화의 끝나지 않은 것. lock이면 잠근다 */
  async openByChat(spaceId: string, chatId: string, lock: boolean): Promise<ProjectRun | null> {
    const rows = await this.sql<ProjectRunRow[]>`
      SELECT * FROM task.project_runs
      WHERE space_id = ${spaceId} AND chat_id = ${chatId} AND status IN ('running', 'waiting_human')
      ${lock ? this.sql`FOR UPDATE` : this.sql``}`;
    return rows[0] ? this.toEntity(rows[0]) : null;
  }

  /** 프로젝트의 일감 (끝 조건 work_items를 따질 때) */
  workItemsOf(projectId: string): Promise<Pick<WorkItemRow, 'id' | 'title' | 'status'>[]> {
    return this.sql<Pick<WorkItemRow, 'id' | 'title' | 'status'>[]>`
      SELECT id, title, status FROM task.work_items WHERE project_id = ${projectId}
      ORDER BY created_at`;
  }

  /** 프로젝트의 명령 (끝 조건 command) */
  async commandsOf(projectId: string): Promise<Readonly<Record<string, string>>> {
    const [row] = await this.sql<{ commands: unknown }[]>`
      SELECT commands FROM task.projects WHERE id = ${projectId}`;
    const raw = row?.commands;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string'),
    );
  }

  /**
   * 그 대화(회차와 그 아래 전부)에서 since 뒤에 끝난 코드 작업의 검사 · 올린 파일, 최근 것부터 (끝 조건 command · 끝 카드).
   * 검사는 러너가 칸에서 돌린 것이라 AI의 말이 아니다
   */
  async codeResultsOf(spaceId: string, chatId: string, since: Date): Promise<RunCodeResult[]> {
    const rows = await this.sql<{ result: unknown }[]>`
      WITH RECURSIVE tree AS (
        SELECT id FROM task.tasks
        WHERE space_id = ${spaceId} AND request_id LIKE ${`${ChatRequest.TURN_PREFIX}${chatId}:%`}
        UNION
        SELECT t.id FROM task.tasks t JOIN tree ON t.parent_id = tree.id
      )
      SELECT t.result FROM task.tasks t JOIN tree ON tree.id = t.id
      WHERE t.kind = ${Task.CODE} AND t.status = ${Task.DONE} AND t.finished_at >= ${since}
      ORDER BY t.finished_at DESC
      LIMIT ${ProjectRunRepository.CODE_RESULTS}`;
    return rows.map((r) => ProjectRunRepository.codeResult(r.result));
  }

  private static readonly CODE_RESULTS = 50;

  /** 자유 형식 결과에서 검사 · 파일만 (모양이 어긋난 줄은 버린다) */
  private static codeResult(result: unknown): RunCodeResult {
    const r = (result ?? {}) as { checks?: unknown; files?: unknown };
    const checks = (Array.isArray(r.checks) ? r.checks : []).flatMap((c) => {
      const k = c as Partial<Record<keyof RunCodeCheck, unknown>>;
      if (typeof k.name !== 'string' || typeof k.ok !== 'boolean') return [];
      const how = typeof k.how === 'string' ? k.how : '';
      return [{ name: k.name, ok: k.ok, how, tail: typeof k.tail === 'string' ? k.tail : '' }];
    });
    const files = (Array.isArray(r.files) ? r.files : []).filter(
      (f): f is string => typeof f === 'string',
    );
    return { checks, files };
  }

  /** 회차의 따진 기록 한 줄 (대화를 잠근 채 회차마다 한 번 부른다) */
  async addCheck(row: ProjectRunCheckNew): Promise<void> {
    await this.insertRows(projectRunChecks, row);
  }
}
