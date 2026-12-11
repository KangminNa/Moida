import { TableRepository } from '../../platform';
import { projectRunChecks, projectRuns } from '../task.schema';
import type { ProjectRunCheckNew, ProjectRunRow, WorkItemRow } from '../task.tables';
import { ProjectRun } from './project-run';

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

  /** 회차의 따진 기록 한 줄 (대화를 잠근 채 회차마다 한 번 부른다) */
  async addCheck(row: ProjectRunCheckNew): Promise<void> {
    await this.insertRows(projectRunChecks, row);
  }
}
