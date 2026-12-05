import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor, SameSiteGuard } from '../../platform';
import { RoomIdInput } from '../room/room.input';
import { TemplateQuery } from '../template/template.query';
import type { CardTemplatesView } from '../template/template.view';
import { CardInput } from './card.input';
import { CardService } from './card.service';
import type { ItemView } from './item.view';

// 카드뉴스 (작업장 W4b, docs/작업장.md 15.2). 관리자(콘솔)와 편집 권한 이상의 회원(/w)이 같은 길을 쓴다 (RoomSeat).
// 찍기는 서버 브라우저가 한다: 꺼져 있으면 502 browser_off, 찍지 못하면 502 card_render, 줄이 60초 넘게 막히면 409 card_busy.
// 템플릿이 카드뉴스가 아니면 422 card_template, 슬롯이 틀리면 card_slot, 장 수(1~20)는 card_pages, 다른 종류의 결과물은 item_kind
//   POST api/rooms/:id/cards        { requestId, title, templateId, cards: [{ slots }], note? } → 결과물 (201)
//   POST api/room-items/:id/cards   { requestId, templateId?, cards, note? } → 결과물 (새 버전, 템플릿을 비우면 마지막 버전의 것)
//   GET  api/rooms/:id/card-templates → { templates: [{ id, name, n, guide, width, height, picked, slots }] } (편집 권한 이상, 고를 템플릿)
//   장의 PNG는 GET api/room-versions/:id/file?page=N (ItemController)
@Controller('api')
@UseGuards(SameSiteGuard)
export class CardController {
  constructor(
    private readonly service: CardService,
    private readonly templates: TemplateQuery,
  ) {}

  @Get('rooms/:id/card-templates')
  cardTemplates(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<CardTemplatesView> {
    return this.templates.cardsFor(actor, RoomIdInput.from(id).id);
  }

  @Post('rooms/:id/cards')
  create(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ItemView> {
    return this.service.create(actor, RoomIdInput.from(id).id, CardInput.create(body));
  }

  @Post('room-items/:id/cards')
  revise(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ItemView> {
    return this.service.revise(actor, CardInput.revise(id, body));
  }
}
