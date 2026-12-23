import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { HubRunInput, ScriptIdInput, ScriptReplyInput } from './script.input';
import { ScriptQuery } from './script.query';
import { ScriptService } from './script.service';
import type { ScriptView } from './script.view';
import { ScriptPlanInput } from './script-plan.input';

// 허브에 맡기는 MCP 도구 (H1 2026-12-17, docs/허브.md 5장). Moda(작업 토큰)만. 설명 · 칸 설명은 hub.tools.ko.json

const STEP = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['exact', 'intent'] },
    hand: { type: 'string', enum: [...ScriptPlanInput.HANDS] },
    verb: { type: 'string', maxLength: 40 },
    args: { type: 'object' },
    text: { type: 'string', maxLength: 500 },
    expect: { type: 'object' },
  },
  required: ['kind'],
};
const STEPS = { type: 'array', items: STEP, minItems: 1, maxItems: ScriptPlanInput.STEPS_MAX };
const WAIT = { type: 'integer', minimum: 0, maximum: 120 };

/** hub_run: 스크립트 하나를 허브에 맡긴다 (dry_run이면 미리 보기만) */
@Injectable()
export class HubRunTool extends BaseTool {
  readonly name = 'hub_run';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      hub_id: { type: 'string', format: 'uuid' },
      request_id: BaseTool.REQUEST_ID,
      script: {
        type: 'object',
        properties: {
          goal: { type: 'string', minLength: 1, maxLength: 500 },
          scope: {
            type: 'object',
            properties: {
              hands: { type: 'array', items: { type: 'string', enum: [...ScriptPlanInput.HANDS] } },
              sites: { type: 'array', items: { type: 'string' } },
              apps: { type: 'array', items: { type: 'string' } },
              folders: { type: 'array', items: { type: 'string' } },
            },
            required: ['hands'],
          },
          steps: STEPS,
          success: { type: 'object' },
          limits: {
            type: 'object',
            properties: {
              seconds: { type: 'integer', minimum: 1, maximum: ScriptPlanInput.SECONDS_MAX },
              retries: { type: 'integer', minimum: 0, maximum: 5 },
              l2_turns: { type: 'integer', minimum: 0, maximum: 60 },
            },
          },
          background: { type: 'string', enum: [...ScriptPlanInput.BACKGROUNDS] },
        },
        required: ['goal', 'scope', 'steps'],
      },
      dry_run: { type: 'boolean' },
      wait_seconds: WAIT,
    },
    required: ['request_id', 'script'],
  };

  constructor(private readonly service: ScriptService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ScriptView> {
    return this.service.run(actor, HubRunInput.fromTool(raw));
  }
}

/** hub_status: 맡긴 스크립트의 지금 모습 (기다릴 수 있다) */
@Injectable()
export class HubStatusTool extends BaseTool {
  readonly name = 'hub_status';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { script_id: { type: 'string', format: 'uuid' }, wait_seconds: WAIT },
    required: ['script_id'],
  };

  constructor(private readonly query: ScriptQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ScriptView> {
    return this.query.status(actor, ScriptIdInput.fromTool(raw));
  }
}

/** hub_reply: 허브가 물은(escalated) 스크립트에 이어 할 단계를 보낸다 */
@Injectable()
export class HubReplyTool extends BaseTool {
  readonly name = 'hub_reply';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: { script_id: { type: 'string', format: 'uuid' }, steps: STEPS, wait_seconds: WAIT },
    required: ['script_id', 'steps'],
  };

  constructor(private readonly service: ScriptService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ScriptView> {
    return this.service.reply(actor, ScriptReplyInput.fromTool(raw));
  }
}

/** hub_stop: 맡긴 스크립트를 멈춘다 */
@Injectable()
export class HubStopTool extends BaseTool {
  readonly name = 'hub_stop';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: { script_id: { type: 'string', format: 'uuid' } },
    required: ['script_id'],
  };

  constructor(private readonly service: ScriptService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ScriptView> {
    return this.service.stop(actor, ScriptIdInput.fromTool(raw));
  }
}
