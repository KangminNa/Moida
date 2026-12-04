import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ProjectIdInput, SaveProjectMapInput } from './project.input';
import { ProjectQuery } from './project.query';
import { ProjectService } from './project.service';
import type { ProjectMapSavedView, ToolProjectsView, ToolProjectView } from './project.view';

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

/** project_map_save: 에이전트가 만든 프로젝트 지도 · 스택 · 명령을 남긴다 (그 작업의 프로젝트에만) */
@Injectable()
export class ProjectMapSaveTool extends BaseTool {
  readonly name = 'project_map_save';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      project_id: { type: 'string', format: 'uuid' },
      map: { type: 'string', maxLength: 20000 },
      stack: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: 12 },
      commands: { type: 'object', additionalProperties: { type: 'string', maxLength: 300 } },
      hosts: { type: 'array', items: { type: 'string', maxLength: 253 }, maxItems: 20 },
      hosts_blocked: { type: 'array', items: { type: 'string', maxLength: 253 }, maxItems: 20 },
      detected: { type: 'boolean' },
    },
    required: ['project_id'],
  };

  constructor(private readonly service: ProjectService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ProjectMapSavedView> {
    return this.service.saveMap(actor, SaveProjectMapInput.from(raw));
  }
}
