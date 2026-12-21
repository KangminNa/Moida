import { PlanPack } from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { SessionTarget } from '../read/session-read.input';
import { SessionLinkQuery } from './session-link.query';
import { SessionPlanInput, SessionRelatedInput } from './session-plan.input';
import { SessionPlanService } from './session-plan.service';
import type { SessionPlanView, SessionRelatedView } from './session-plan.view';

// context 계획 C2의 MCP 도구. 설명 · 칸 설명은 session.tools.ko.json에.
// 권한은 당겨 읽기와 같다 (작업 토큰 · memory 기기). 기록은 작업 토큰일 때만 (SessionPlanService)

/** session_plan: 요청 하나에 볼 지난 회차를 AI 없이 고른다 (위 20개, 세션마다 3개) */
@Injectable()
export class SessionPlanTool extends BaseTool {
  readonly name = 'session_plan';
  readonly scope = Actor.MEMORY;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      request: { type: 'string', minLength: 1, maxLength: 4000 },
      terms: {
        type: 'array',
        items: { type: 'string', minLength: 1, maxLength: 80 },
        maxItems: SessionPlanInput.TERMS_MAX,
      },
      targets: {
        type: 'array',
        items: { type: 'string', minLength: 3, maxLength: SessionTarget.MAX + 20 },
        maxItems: SessionPlanInput.TERMS_MAX,
      },
      since: { type: 'string', format: 'date-time' },
      until: { type: 'string', format: 'date-time' },
      cwd: { type: 'string', minLength: 1, maxLength: 500 },
      limit: { type: 'integer', minimum: 1, maximum: SessionPlanInput.LIMIT_MAX },
      for: { type: 'string', enum: SessionPlanInput.FOR },
      budget: { type: 'integer', minimum: PlanPack.MIN, maximum: PlanPack.MAX },
      pins: {
        type: 'array',
        items: { type: 'string', minLength: 36, maxLength: 50 },
        maxItems: SessionPlanInput.PINS_MAX,
      },
    },
    required: ['request'],
  };

  constructor(private readonly service: SessionPlanService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionPlanView> {
    return this.service.plan(actor, SessionPlanInput.fromTool(raw));
  }
}

/** session_related: 세션 하나와 이어진 세션 (같이 읽힌 것 · 같은 드문 대상) */
@Injectable()
export class SessionRelatedTool extends BaseTool {
  readonly name = 'session_related';
  readonly scope = Actor.MEMORY;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      session_id: { type: 'string', format: 'uuid' },
      limit: { type: 'integer', minimum: 1, maximum: SessionRelatedInput.LIMIT_MAX },
    },
    required: ['session_id'],
  };

  constructor(private readonly query: SessionLinkQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionRelatedView> {
    return this.query.related(actor, SessionRelatedInput.fromTool(raw));
  }
}
