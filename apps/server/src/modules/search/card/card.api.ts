import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { CardIdInput, ListCardsInput, SaveCardInput } from './card.input';
import { CardQuery } from './card.query';
import { CardService } from './card.service';
import type { CardPageView, CardReceiptView, CardView } from './card.view';

// 카드 (콘솔 › 검색 › 카드, docs/검색.md 13.3). 관리자만 (Service · Query 첫 줄에서 확인).
// 에이전트는 MCP save_card로 넣는다. 공개 여부는 없다 (검색은 가입한 사람만)
@Controller('api/cards')
export class CardController {
  constructor(
    private readonly query: CardQuery,
    private readonly service: CardService,
  ) {}

  /** 목록 ?q=&category=&cursor= */
  @Get()
  list(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<CardPageView> {
    return this.query.list(actor, ListCardsInput.from(raw));
  }

  @Get(':id')
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<CardView> {
    return this.query.get(actor, CardIdInput.from(id));
  }

  /** 넣기 { requestId, kind, category, title, line, facts?, …, url, sourceName, replaces? } */
  @Post()
  add(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<CardReceiptView> {
    return this.service.add(actor, SaveCardInput.from(body));
  }
}
