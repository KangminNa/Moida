import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ProjectIdInput } from './project.input';
import { ProjectQuery } from './project.query';
import type { ToolProjectsView, ToolProjectView } from './project.view';

// AI 도구가 읽는 프로젝트 (docs/운영.md 13.2). 설명 · 칸 설명은 task.tools.ko.json에 적는다.

/** projects: 보관하지 않은 프로젝트의 머리 */
@Injectable()
export class ProjectsTool extends BaseTool {
  readonly name = 'projects';
  readonly scope = Actor.READ_ALL;
  readonly readOnly = true;
  readonly inputSchema = { properties: {} };

  constructor(private readonly query: ProjectQuery) {
    super();
  }

  handle(actor: Actor): Promise<ToolProjectsView> {
    return this.query.forTool(actor);
  }
}

/** project { id }: 하나의 지도 · 스택 · 명령 */
@Injectable()
export class ProjectTool extends BaseTool {
  readonly name = 'project';
  readonly scope = Actor.READ_ALL;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { id: { type: 'string', format: 'uuid' } },
    required: ['id'],
  };

  constructor(private readonly query: ProjectQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ToolProjectView> {
    return this.query.oneForTool(actor, ProjectIdInput.from(raw));
  }
}
