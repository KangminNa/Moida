import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { OfferDraftsInput } from './chat-drafts.input';
import { ChatDraftsService } from './chat-drafts.service';
import type { DraftsOfferedView } from './chat-update.view';
import { TurnDrafts } from './turn-drafts.policy';

// 시안 고르기 MCP 도구 (docs/운영.md 13.4, P4). 글은 task.tools.ko.json에.

/** offer_drafts: 대표가 디자인 시안 2~3벌을 대화의 카드로 내고 회차를 끝낸다. 관리자가 고른 시안이 다음 회차로 온다 */
@Injectable()
export class OfferDraftsTool extends BaseTool {
  readonly name = 'offer_drafts';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      summary: { type: 'string', maxLength: TurnDrafts.SUMMARY_MAX },
      work_item_id: { type: 'string' },
      drafts: {
        type: 'array',
        minItems: TurnDrafts.MIN,
        maxItems: TurnDrafts.MAX,
        items: {
          type: 'object',
          properties: {
            output_id: { type: 'string' },
            room_version_id: { type: 'string' },
            title: { type: 'string', maxLength: TurnDrafts.TITLE_MAX },
            note: { type: 'string', maxLength: TurnDrafts.NOTE_MAX },
          },
          required: ['title'],
        },
      },
    },
    required: ['summary', 'drafts'],
  };

  constructor(private readonly drafts: ChatDraftsService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<DraftsOfferedView> {
    return this.drafts.offer(actor, OfferDraftsInput.from(raw));
  }
}
