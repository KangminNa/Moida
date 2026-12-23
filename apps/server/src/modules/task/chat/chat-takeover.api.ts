import { Controller, Get, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { TakeoverInput } from './chat-takeover.input';
import { ChatTakeoverQuery } from './chat-takeover.query';
import type { TakeoverLinksView, TakeoverView } from './chat-takeover.view';

// 세션 이어받기 (O5c 2026-12-23, docs/팀.md 8장): 이어받기 전에 보는 카드. 이어받기 자체는 POST /api/chats의 takeover
@Controller('api/takeover')
export class ChatTakeoverController {
  constructor(private readonly query: ChatTakeoverQuery) {}

  @Get()
  card(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<TakeoverView> {
    return this.query.card(actor, TakeoverInput.from(query));
  }

  @Get('links')
  links(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<TakeoverLinksView> {
    return this.query.links(actor, TakeoverInput.from(query));
  }
}
