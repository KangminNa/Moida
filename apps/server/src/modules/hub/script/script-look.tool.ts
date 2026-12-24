import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ScriptService } from './script.service';
import type { ScriptView } from './script.view';
import { HubDoInput } from './script-do.input';
import { HubActInput, HubLookInput } from './script-look.input';
import { ScriptPlanInput } from './script-plan.input';

// 보고 → 생각하고 → 하기 (H4e 2026-12-18, docs/허브.md 8k장). Moda(작업 토큰)만. 설명 · 칸 설명은 hub.tools.ko.json.
// 끝 결과의 그림(화면 · 창)은 MCP 그림으로 붙는다 (ScriptView.images)

const MONITOR = { type: 'integer', minimum: 1, maximum: 8 };

/** hub_look: 그 컴퓨터의 화면 전체 · 모든 창 · 데스크톱을 본다 */
@Injectable()
export class HubLookTool extends BaseTool {
  readonly name = 'hub_look';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      hub_id: { type: 'string', format: 'uuid' },
      monitor: MONITOR,
      app: { type: 'string', maxLength: 100 },
    },
  };

  constructor(private readonly service: ScriptService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ScriptView> {
    return this.service.run(actor, HubLookInput.fromTool(raw).run);
  }
}

/** hub_act: 데스크톱 손으로 몇 단계(3개까지)만 하고 바뀐 화면을 받는다 */
@Injectable()
export class HubActTool extends BaseTool {
  readonly name = 'hub_act';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      hub_id: { type: 'string', format: 'uuid' },
      request_id: BaseTool.REQUEST_ID,
      why: { type: 'string', minLength: 1, maxLength: 200 },
      steps: {
        type: 'array',
        minItems: 1,
        maxItems: HubActInput.STEPS_MAX,
        items: {
          type: 'object',
          properties: { verb: { type: 'string', maxLength: 40 }, args: { type: 'object' } },
          required: ['verb'],
        },
      },
      apps: { type: 'array', items: { type: 'string', maxLength: 100 }, maxItems: 20 },
      look: { type: 'string', enum: ['screen', 'window', 'none'] },
      background: { type: 'string', enum: [...ScriptPlanInput.BACKGROUNDS] },
      monitor: MONITOR,
      wait_seconds: { type: 'integer', minimum: 0, maximum: 120 },
    },
    required: ['request_id', 'why', 'steps'],
  };

  constructor(private readonly service: ScriptService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ScriptView> {
    return this.service.run(actor, HubActInput.fromTool(raw).run);
  }
}

/** hub_do: 목표 하나를 그 컴퓨터의 앱이 화면을 보며 끝까지 한다 (V1 2026-12-22, docs/허브.md 5m장) */
@Injectable()
export class HubDoTool extends BaseTool {
  readonly name = 'hub_do';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      hub_id: { type: 'string', format: 'uuid' },
      request_id: BaseTool.REQUEST_ID,
      goal: { type: 'string', minLength: 1, maxLength: HubDoInput.GOAL_MAX },
      app: { type: 'string', maxLength: 100 },
      url: { type: 'string', maxLength: 500 },
      tab: { type: 'string', maxLength: 200 },
      feature: { type: 'string', maxLength: 40 },
      aim: { type: 'string', maxLength: HubDoInput.AIM_MAX },
      until: { type: 'string', maxLength: 500 },
      steps: {
        type: 'array',
        minItems: 2,
        maxItems: HubDoInput.STEPS_MAX,
        items: {
          type: 'object',
          properties: {
            do: { type: 'string', maxLength: 500 },
            until: { type: 'string', maxLength: 300 },
          },
          required: ['do'],
        },
      },
      seconds: { type: 'integer', minimum: 10, maximum: HubDoInput.SECONDS_MAX },
      monitor: MONITOR,
      wait_seconds: { type: 'integer', minimum: 0, maximum: 120 },
    },
    required: ['request_id', 'goal'],
  };

  constructor(private readonly service: ScriptService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ScriptView> {
    return this.service.run(actor, HubDoInput.fromTool(raw).run);
  }
}
