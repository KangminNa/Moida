import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { KeepToolInput } from './project-tool.input';
import { ProjectToolService } from './project-tool.service';
import type { ToolKeptView } from './project-tool.view';

/** tool_keep: 칸 일의 에이전트가 만든 스크립트를 그 프로젝트의 도구로 남긴다 (설명은 task.tools.ko.json) */
@Injectable()
export class ToolKeepTool extends BaseTool {
  readonly name = 'tool_keep';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      name: { type: 'string', maxLength: 40 },
      summary: { type: 'string', maxLength: 300 },
      run: { type: 'string', maxLength: 300 },
      files: {
        type: 'array',
        maxItems: 20,
        items: {
          type: 'object',
          properties: { path: { type: 'string' }, text: { type: 'string' } },
          required: ['path', 'text'],
        },
      },
    },
    required: ['name', 'summary', 'run', 'files'],
  };

  constructor(private readonly service: ProjectToolService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ToolKeptView> {
    return this.service.keep(actor, KeepToolInput.from(raw));
  }
}
