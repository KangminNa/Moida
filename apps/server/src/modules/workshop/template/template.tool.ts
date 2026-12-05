import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { TemplateProposeInput, TemplateToolInput } from './template.input';
import { TemplateQuery } from './template.query';
import { TemplateService } from './template.service';
import type { TemplateProposeView, TemplateToolView } from './template.view';

// 에이전트의 템플릿 (작업장 W4a, docs/작업장.md 15.1). 설명 · 칸 설명은 workshop.tools.ko.json에

/** 그 일의 작업이 고른 템플릿 하나의 마지막 버전 전체 (카드뉴스 html · css 포함) */
@Injectable()
export class RoomTemplateTool extends BaseTool {
  readonly name = 'room_template';
  readonly scope = Actor.AGENT;
  /** 회원의 AI(W3d)도: 카드뉴스의 슬롯을 보려고 (W4b) */
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { template_id: { type: 'string', format: 'uuid' } },
    required: ['template_id'],
  };

  constructor(private readonly query: TemplateQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<TemplateToolView> {
    return this.query.forTool(actor, TemplateToolInput.fromTool(raw).templateId);
  }
}

/** 회고의 템플릿 제안: 관리자가 받으면 새 버전이 된다 */
@Injectable()
export class TemplateProposeTool extends BaseTool {
  readonly name = 'template_propose';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', minLength: 1, maxLength: 200 },
      template_id: { type: 'string', format: 'uuid' },
      base_n: { type: 'integer', minimum: 1 },
      guide: { type: 'string', maxLength: 8000 },
      rules: {
        type: 'object',
        properties: {
          banned: { type: 'array', maxItems: 100, items: { type: 'string', maxLength: 50 } },
          minChars: { type: 'integer', minimum: 1 },
          maxChars: { type: 'integer', minimum: 1 },
          headingMax: { type: 'integer', minimum: 1, maximum: 6 },
        },
        additionalProperties: false,
      },
      reason: { type: 'string', minLength: 1, maxLength: 1000 },
    },
    required: ['request_id', 'template_id', 'base_n', 'reason'],
  };

  constructor(private readonly service: TemplateService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<TemplateProposeView> {
    return this.service.propose(actor, TemplateProposeInput.fromTool(raw));
  }
}
