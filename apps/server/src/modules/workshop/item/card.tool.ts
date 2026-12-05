import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { CardInput } from './card.input';
import { CardService } from './card.service';
import type { CardPutView } from './card.view';
import { CardDeck } from './card-deck.policy';
import { ItemFiles } from './item-files.policy';

/** 카드뉴스 찍기 (W4b): 작업이 고른 카드뉴스 템플릿의 슬롯을 장마다 채워 새 결과물 · 새 버전으로. 설명은 workshop.tools.ko.json */
@Injectable()
export class RoomCardTool extends BaseTool {
  readonly name = 'room_card';
  readonly scope = Actor.AGENT;
  /** 회원의 AI(W3d)도: 토큰이 열린 작업 하나에서 */
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', format: 'uuid' },
      item_id: { type: 'string', format: 'uuid' },
      title: { type: 'string', maxLength: ItemFiles.NAME_MAX },
      template_id: { type: 'string', format: 'uuid' },
      cards: {
        type: 'array',
        minItems: 1,
        maxItems: CardDeck.PAGES_MAX,
        items: {
          type: 'object',
          properties: {
            slots: { type: 'object', additionalProperties: { type: 'string' } },
          },
          required: ['slots'],
        },
      },
      note: { type: 'string', maxLength: 300 },
    },
    required: ['template_id', 'cards'],
  };

  constructor(private readonly service: CardService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<CardPutView> {
    return this.service.put(actor, CardInput.fromTool(raw));
  }
}
