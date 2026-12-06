import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, ProjectAutomations } from '../../platform';
import type { ProjectRow, ScheduleRow } from '../task.tables';
import type { ProjectIdInput } from './project.input';
import { ProjectQuery } from './project.query';
import { ProjectAutomationsView, ProjectOverviewView } from './project-board.view';

// 프로젝트 화면의 자동화 · 개요 (C, docs/작업장.md 17.4, 관리자만).
// 프로젝트의 일 = 맨 위 일(하위 작업 아님) 가운데 그 프로젝트의 대화 · 자동화 · 일감에서 나온 것
@Injectable()
export class ProjectBoardQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly projects: ProjectQuery,
    private readonly registry: ProjectAutomations,
  ) {
    super(db);
  }

  async automations(actor: Actor, req: ProjectIdInput): Promise<ProjectAutomationsView> {
    const project = await this.projects.rowOfOwner(actor, req.id);
    const [schedules, modules] = await Promise.all([
      this.schedulesOf(project),
      this.registry.list(this.sql, project.kind, project.space_id),
    ]);
    return new ProjectAutomationsView(schedules, modules);
  }

  async overview(actor: Actor, req: ProjectIdInput): Promise<ProjectOverviewView> {
    const project = await this.projects.rowOfOwner(actor, req.id);
    const { space_id: space, id } = project;
    const [row] = await this.sql<{ running: number; watching: number; waiting: number }[]>`
      WITH mine AS (
        SELECT t.id, t.status, t.wait_reason
        FROM task.tasks t
        LEFT JOIN task.chats c ON c.id::text = t.payload->'chat'->>'chatId'
        LEFT JOIN task.schedules s ON s.id::text = t.payload->'schedule'->>'id'
        LEFT JOIN task.work_items w ON w.id::text = t.payload->>'work_item_id'
        WHERE t.space_id = ${space} AND t.parent_id IS NULL AND t.deleted_at IS NULL
          AND t.status IN ('queued', 'running', 'waiting')
          AND (c.project_id = ${id} OR s.project_id = ${id} OR w.project_id = ${id})
      )
      SELECT
        (SELECT count(*) FROM mine WHERE status IN ('queued', 'running'))::int AS running,
        (SELECT count(*) FROM mine WHERE status = 'waiting' AND wait_reason <> 'approval')::int AS watching,
        (SELECT count(*) FROM task.approvals a
          WHERE a.space_id = ${space} AND a.status = 'pending'
            AND (a.task_id IN (SELECT id FROM mine)
              OR a.chat_id IN (SELECT c.id FROM task.chats c
                WHERE c.space_id = ${space} AND c.project_id = ${id})))::int AS waiting`;
    const [schedules, modules] = await Promise.all([
      this.schedulesOf(project),
      this.registry.list(this.sql, project.kind, space),
    ]);
    const all = [...schedules.map((s) => s.enabled), ...modules.map((m) => m.enabled)];
    return new ProjectOverviewView(row ?? { running: 0, watching: 0, waiting: 0 }, {
      enabled: all.filter(Boolean).length,
      total: all.length,
    });
  }

  private schedulesOf(project: ProjectRow): Promise<ScheduleRow[]> {
    return this.sql<ScheduleRow[]>`
      SELECT * FROM task.schedules
      WHERE space_id = ${project.space_id} AND project_id = ${project.id}
      ORDER BY created_at, id`;
  }
}
