import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import { projectRunChecks, projectRuns } from '../task.schema';
import { ProjectRunDetailView, ProjectRunListView } from './project-run.view';

// 끝까지 모드 읽기 (2026-12-11, 관리자만): 프로젝트의 것들 (최근 것부터) · 하나와 회차마다 따진 결과
@Injectable()
export class ProjectRunQuery extends BaseQuery {
  private static readonly LIST_MAX = 20;

  async list(actor: Actor, projectId: string): Promise<ProjectRunListView> {
    actor.assertOwner();
    const rows = await this.rows(
      projectRuns,
      { space_id: actor.requireSpace(), project_id: projectId },
      { order: ['created_at desc'], limit: ProjectRunQuery.LIST_MAX },
    );
    return new ProjectRunListView(rows);
  }

  async detail(actor: Actor, id: string): Promise<ProjectRunDetailView> {
    actor.assertOwner();
    const row = await this.row(projectRuns, { space_id: actor.requireSpace(), id });
    if (!row) throw new NotFound('끝까지 모드를 찾을 수 없어요');
    const checks = await this.rows(projectRunChecks, { run_id: id }, { order: ['turn'] });
    return new ProjectRunDetailView(row, checks);
  }
}
