import { TableRepository } from '../../platform';
import { projectToolRevisions, projectTools } from '../task.schema';
import type { ProjectToolRow } from '../task.tables';
import { ProjectTool } from './project-tool';

// task.project_tools ↔ ProjectTool (2026-12-10 맡기면 끝까지 B). 새 판이면 판 표(task.project_tool_revisions, 추가만)에 함께 쌓는다
export class ProjectToolRepository extends TableRepository<ProjectToolRow, ProjectTool> {
  protected readonly table = projectTools;
  protected readonly noun = '도구';

  protected toEntity(row: ProjectToolRow): ProjectTool {
    return ProjectTool.restore(row);
  }

  /**
   * 그 프로젝트의 살아 있는 도구를 잠그고 같은 이름의 것(없으면 null)과 살아 있는 수를 준다.
   * 줄이 없을 수 있어 프로젝트마다 advisory 잠금을 먼저 잡는다 (같은 이름을 동시에 만들거나 상한을 넘지 않게)
   */
  async lockByName(
    projectId: string,
    name: string,
  ): Promise<{ tool: ProjectTool | null; live: number }> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.project_tools:${projectId}`}, 0))`;
    const rows = await this.sql<ProjectToolRow[]>`
      SELECT * FROM task.project_tools WHERE project_id = ${projectId} AND deleted_at IS NULL
      FOR UPDATE`;
    const row = rows.find((r) => r.name === name);
    return { tool: row ? this.toEntity(row) : null, live: rows.length };
  }

  /** 도구를 저장하고 지금 판을 판 표에 한 줄 더한다 (새 도구이거나 내용이 바뀌었을 때만 부른다) */
  async keep(tool: ProjectTool, now: Date): Promise<void> {
    await this.save(tool);
    await this.insertRows(projectToolRevisions, tool.revisionRow(now));
  }
}
