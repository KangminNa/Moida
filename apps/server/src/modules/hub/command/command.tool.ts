import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ScriptService } from '../script/script.service';
import type { ScriptView } from '../script/script.view';
import { ScriptPlanInput } from '../script/script-plan.input';
import { CommandFindInput, CommandRunInput, CommandSaveInput } from './command.input';
import { CommandQuery } from './command.query';
import { CommandService } from './command.service';
import type {
  CommandBookView,
  CommandSavedView,
  CommandTidyAnswerView,
  CommandTidyView,
} from './command.view';
import { CommandTakeInput, CommandTidyAnswerInput } from './command-tidy.input';

// 명령 책 도구 (T8 2026-12-18, docs/허브.md 5e장). Moda(작업 토큰)만. 설명 · 칸 설명은 hub.tools.ko.json

/** hub_commands: 명령 책에서 찾는다 (name이면 그 하나를 틀까지) */
@Injectable()
export class HubCommandsTool extends BaseTool {
  readonly name = 'hub_commands';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      query: { type: 'string', maxLength: 100 },
      hand: { type: 'string', enum: [...ScriptPlanInput.HANDS] },
      name: { type: 'string', maxLength: 40 },
    },
  };

  constructor(private readonly query: CommandQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<CommandBookView> {
    return this.query.book(actor, CommandFindInput.fromTool(raw));
  }
}

/** hub_command_run: 명령 하나를 값과 함께 허브에 맡긴다 (hub_run과 같은 길) */
@Injectable()
export class HubCommandRunTool extends BaseTool {
  readonly name = 'hub_command_run';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      name: { type: 'string', maxLength: 40 },
      args: { type: 'object' },
      goal: { type: 'string', maxLength: 500 },
      hub_id: { type: 'string', format: 'uuid' },
      request_id: BaseTool.REQUEST_ID,
      dry_run: { type: 'boolean' },
      wait_seconds: { type: 'integer', minimum: 0, maximum: 120 },
    },
    required: ['name', 'request_id'],
  };

  constructor(private readonly scripts: ScriptService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ScriptView> {
    return this.scripts.runCommand(actor, CommandRunInput.fromTool(raw));
  }
}

/** hub_command_save: 끝까지 해낸 스크립트를 근거로 새 명령 · 새 판을 남긴다 */
@Injectable()
export class HubCommandSaveTool extends BaseTool {
  readonly name = 'hub_command_save';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      name: { type: 'string', pattern: '^[a-z][a-z0-9_]{1,39}$' },
      summary: { type: 'string', minLength: 1, maxLength: 200 },
      params: {
        type: 'array',
        maxItems: 10,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', maxLength: 40 },
            summary: { type: 'string', maxLength: 200 },
            optional: { type: 'boolean' },
            default: { type: 'string', maxLength: 500 },
          },
          required: ['name', 'summary'],
        },
      },
      hands: { type: 'array', items: { type: 'string', enum: [...ScriptPlanInput.HANDS] } },
      systems: { type: 'array', items: { type: 'string', enum: ['windows', 'macos', 'linux'] } },
      template: {
        type: 'object',
        properties: {
          scope: { type: 'object' },
          steps: { type: 'array', minItems: 1, maxItems: ScriptPlanInput.STEPS_MAX },
          success: { type: 'object' },
          limits: { type: 'object' },
        },
        required: ['scope', 'steps'],
      },
      from_script_id: { type: 'string', format: 'uuid' },
      note: { type: 'string', maxLength: 500 },
    },
    required: ['name', 'summary', 'template', 'from_script_id'],
  };

  constructor(private readonly service: CommandService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<CommandSavedView> {
    return this.service.save(actor, CommandSaveInput.fromTool(raw));
  }
}

/** hub_command_take: 서버 러너가 명령 큐에서 하나를 꺼낸다 (T8b) */
@Injectable()
export class HubCommandTakeTool extends BaseTool {
  readonly name = 'hub_command_take';
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  readonly inputSchema = { properties: {} };

  constructor(private readonly service: CommandService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<CommandTidyView> {
    return this.service.take(actor, CommandTakeInput.fromTool(raw));
  }
}

/** hub_command_tidy_answer: 꺼낸 것의 답 (모델의 글 그대로) */
@Injectable()
export class HubCommandTidyAnswerTool extends BaseTool {
  readonly name = 'hub_command_tidy_answer';
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      id: { type: 'string', format: 'uuid' },
      text: { type: 'string', maxLength: CommandTidyAnswerInput.TEXT_MAX },
      error: { type: 'string', maxLength: 300 },
    },
    required: ['id'],
  };

  constructor(private readonly service: CommandService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<CommandTidyAnswerView> {
    return this.service.tidyAnswer(actor, CommandTidyAnswerInput.fromTool(raw));
  }
}
