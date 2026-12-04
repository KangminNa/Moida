import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { SaveRepoHooksInput } from './hook.input';
import { HookService } from './hook.service';
import type { HookSetView } from './hook.view';

/** repo_hooks_save: 러너가 저장소의 .moida/hooks.json을 읽어 알린다 (그 작업의 프로젝트에만, 설명은 task.tools.ko.json) */
@Injectable()
export class RepoHooksSaveTool extends BaseTool {
  readonly name = 'repo_hooks_save';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      project_id: { type: 'string', format: 'uuid' },
      hooks: { type: 'object' },
    },
    required: ['project_id', 'hooks'],
  };

  constructor(private readonly service: HookService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<HookSetView> {
    return (await this.service.saveRepo(actor, SaveRepoHooksInput.from(raw))).view();
  }
}
