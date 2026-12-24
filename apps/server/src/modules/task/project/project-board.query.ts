import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database } from '../../platform';
import type { ProjectRow, ScheduleRow } from '../task.tables';
import type { ProjectIdInput } from './project.input';
import { ProjectQuery } from './project.query';
import { ProjectAutomationsView } from './project-board.view';

// 프로젝트 화면의 자동화 (C, docs/작업장.md 17.4, 관리자만)
@Injectable()
export class ProjectBoardQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly projects: ProjectQuery,
  ) {
    super(db);
  }

  async automations(actor: Actor, req: ProjectIdInput): Promise<ProjectAutomationsView> {
    const project = await this.projects.rowOfOwner(actor, req.id);
    return new ProjectAutomationsView(await this.schedulesOf(project));
  }

  private schedulesOf(project: ProjectRow): Promise<ScheduleRow[]> {
    return this.sql<ScheduleRow[]>`
      SELECT * FROM task.schedules
      WHERE space_id = ${project.space_id} AND project_id = ${project.id}
      ORDER BY created_at, id`;
  }
}
