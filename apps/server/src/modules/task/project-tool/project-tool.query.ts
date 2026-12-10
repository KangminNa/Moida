import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, NotFound } from '../../platform';
import { Task } from '../task/task';
import { projectTools } from '../task.schema';
import type { ProjectToolRow, TaskRow } from '../task.tables';
import type { ProjectToolRef } from './project-tool.input';
import {
  JobProjectToolsView,
  ProjectToolDetailView,
  ProjectToolListView,
} from './project-tool.view';

// 프로젝트 도구 읽기 (2026-12-10 맡기면 끝까지 B): 콘솔(관리자) · 일에 싣기(러너) · 남길 자리(작업 토큰)
@Injectable()
export class ProjectToolQuery extends BaseQuery {
  /** 콘솔: 그 프로젝트의 살아 있는 도구 (이름순) */
  async list(actor: Actor, projectId: string): Promise<ProjectToolListView> {
    actor.assertOwner();
    const rows = await this.sql<ProjectToolRow[]>`
      SELECT * FROM task.project_tools
      WHERE space_id = ${actor.requireSpace()} AND project_id = ${projectId} AND deleted_at IS NULL
      ORDER BY name`;
    return new ProjectToolListView(rows);
  }

  /** 콘솔: 도구 하나와 파일의 글 */
  async detail(actor: Actor, ref: ProjectToolRef): Promise<ProjectToolDetailView> {
    actor.assertOwner();
    const row = await this.row(projectTools, {
      space_id: actor.requireSpace(),
      project_id: ref.projectId,
      id: ref.toolId,
      deleted_at: null,
    });
    if (!row) throw new NotFound('도구를 찾을 수 없어요');
    return new ProjectToolDetailView(row);
  }

  /** 일에 싣는다 (러너): 그 프로젝트의 도구. 그 일이 칸 일(만들기 · 코드)일 때만 파일을 함께 */
  async forJob(
    actor: Actor,
    spaceId: string,
    projectId: string | null,
    taskId: string,
  ): Promise<JobProjectToolsView> {
    actor.assertCan(Actor.RUN);
    if (projectId === null) return new JobProjectToolsView([], false);
    const sandboxed = await this.kindIsSandboxed(spaceId, taskId);
    const rows = await this.sql<ProjectToolRow[]>`
      SELECT * FROM task.project_tools
      WHERE space_id = ${spaceId} AND project_id = ${projectId} AND deleted_at IS NULL
      ORDER BY name`;
    return new JobProjectToolsView(rows, sandboxed);
  }

  /** 작업 토큰의 일이 칸 일(만들기 · 코드)인가 */
  async sandboxed(actor: Actor, taskId: string): Promise<boolean> {
    actor.assertCan(Actor.AGENT);
    return this.kindIsSandboxed(actor.requireSpace(), taskId);
  }

  private async kindIsSandboxed(spaceId: string, taskId: string): Promise<boolean> {
    const [row] = await this.sql<Pick<TaskRow, 'kind'>[]>`
      SELECT kind FROM task.tasks WHERE id = ${taskId} AND space_id = ${spaceId}`;
    return row !== undefined && Task.SANDBOXED.includes(row.kind);
  }
}
