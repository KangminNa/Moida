import { Injectable } from '@nestjs/common';
import { Actor, Database, EntityService, Forbidden, RuleViolation, type Sql } from '../../platform';
import { ProjectQuery } from '../project/project.query';
import { ProjectTool } from './project-tool';
import type { KeepToolInput, RemoveToolInput } from './project-tool.input';
import { ProjectToolQuery } from './project-tool.query';
import { ProjectToolRepository } from './project-tool.repository';
import type { ToolKeptView } from './project-tool.view';

// 프로젝트 도구 쓰기 (2026-12-10 맡기면 끝까지 B). 남기기는 칸 일(만들기 · 코드)의 작업 토큰이 승인 없이 (칸 안에서만 돌고
// 비밀 · 막힌 호스트에 닿지 못한다, 원칙 7의 Moda 몫). 지우기는 관리자
@Injectable()
export class ProjectToolService extends EntityService<ProjectTool> {
  constructor(
    db: Database,
    private readonly query: ProjectToolQuery,
    private readonly projects: ProjectQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): ProjectToolRepository {
    return new ProjectToolRepository(tx);
  }

  /** tool_keep: 그 일의 프로젝트에 도구를 남긴다. 같은 이름이면 새 판, 내용이 같으면 그대로 (changed false) */
  async keep(actor: Actor, req: KeepToolInput): Promise<ToolKeptView> {
    actor.assertCan(Actor.AGENT);
    const taskId = actor.runTask();
    if (!taskId) throw new Forbidden(Actor.AGENT);
    if (!(await this.query.sandboxed(actor, taskId)))
      throw new RuleViolation('도구는 칸 일(만들기 · 코드)에서 만들고 시험한 뒤 남겨요');
    const projectId = await this.projects.idOfTask(actor, taskId);
    if (projectId === null)
      throw new RuleViolation('프로젝트에 묶인 일이 아니에요. 도구는 프로젝트마다 남아요');
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const now = new Date();
      const repo = this.store(tx);
      const { tool, live } = await repo.lockByName(projectId, req.name);
      const kept =
        tool ?? ProjectTool.open({ spaceId, projectId, taskId }, req.name, req.body, live, now);
      const changed = tool === null || tool.revise(req.body, taskId, now);
      if (changed) await repo.keep(kept, now);
      return kept.kept(changed);
    });
  }

  /** 관리자가 도구를 지운다 (판은 남는다) */
  remove(actor: Actor, req: RemoveToolInput): Promise<ProjectTool> {
    return this.changeAsOwner(actor, req, (tool) => tool.remove(req.projectId, new Date()));
  }
}
