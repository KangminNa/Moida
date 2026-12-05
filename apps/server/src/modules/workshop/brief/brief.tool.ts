import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { BriefWorkInput } from './brief.input';
import { BriefService } from './brief.service';
import type { BriefWorkView } from './brief.view';

// 에이전트의 작업 기억 쓰기 (작업장 W3a, docs/작업장.md 14.1): 그 일의 작업에만. 설명 · 칸 설명은 workshop.tools.ko.json에
@Injectable()
export class RoomBriefTool extends BaseTool {
  readonly name = 'room_brief';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', minLength: 1, maxLength: 200 },
      add: {
        type: 'array',
        maxItems: BriefWorkInput.ADD_MAX,
        items: {
          type: 'object',
          properties: {
            section: {
              type: 'string',
              enum: ['goal', 'decision', 'rejected', 'feedback', 'question', 'next'],
            },
            body: { type: 'string', minLength: 1, maxLength: 300 },
          },
          required: ['section', 'body'],
        },
      },
      end: {
        type: 'array',
        maxItems: BriefWorkInput.END_MAX,
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            reason: { type: 'string', maxLength: 300 },
          },
          required: ['id'],
        },
      },
    },
    required: ['request_id'],
  };

  constructor(private readonly service: BriefService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<BriefWorkView> {
    return this.service.work(actor, BriefWorkInput.fromTool(raw));
  }
}
