import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { CARD_KIND } from '../search.tables';
import { Card } from './card';
import { SaveCardInput } from './card.input';
import { CardService } from './card.service';
import type { CardReceiptView } from './card.view';
import { CardFacts } from './card-facts.policy';

// 에이전트가 카드 한 장을 넣는다 (docs/검색.md 13.4). 작업 토큰만. 설명 · 칸 설명은 search.tools.ko.json에
@Injectable()
export class SaveCardTool extends BaseTool {
  readonly name = 'save_card';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', maxLength: 200 },
      kind: { type: 'string', enum: [...CARD_KIND].filter((k) => k !== 'output') },
      category: { type: 'string', maxLength: Card.CATEGORY_MAX },
      title: { type: 'string', maxLength: Card.TITLE_MAX },
      line: { type: 'string', maxLength: Card.LINE_MAX },
      facts: {
        type: 'object',
        properties: Object.fromEntries(
          CardFacts.KEYS.map((k) => [k, { type: k === 'free' ? 'boolean' : 'string' }]),
        ),
        additionalProperties: false,
      },
      region: { type: 'string', pattern: '^[0-9]{2,10}$' },
      starts_on: { type: 'string', format: 'date' },
      ends_on: { type: 'string', format: 'date' },
      topics: {
        type: 'array',
        items: { type: 'string', maxLength: Card.TOPIC_MAX },
        maxItems: Card.TOPICS_MAX,
      },
      quote: { type: 'string', maxLength: Card.QUOTE_MAX },
      url: { type: 'string', format: 'uri' },
      source_name: { type: 'string', maxLength: 100 },
      license: { type: 'string', maxLength: 60 },
      fetched_at: { type: 'string', format: 'date-time' },
      expires_at: { type: 'string', format: 'date-time' },
      replaces: { type: 'string', format: 'uuid' },
      collect_id: { type: 'string', format: 'uuid' },
    },
    required: ['request_id', 'kind', 'category', 'title', 'line', 'url', 'source_name'],
  };

  constructor(private readonly cards: CardService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<CardReceiptView> {
    return this.cards.addByAgent(actor, SaveCardInput.fromTool(raw));
  }
}
