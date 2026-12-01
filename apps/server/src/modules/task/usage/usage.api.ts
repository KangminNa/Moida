import { Controller, Get, Param } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { ChatIdInput } from '../chat/chat.input';
import { UsageQuery } from './usage.query';
import type { ChatCostView, UsageView } from './usage.view';

// 홈의 사용량: 에이전트별 토큰과 구독 사용률. 주인만 (Query 첫 줄에서 확인).
@Controller('api/usage')
export class UsageController {
  constructor(private readonly usage: UsageQuery) {}

  @Get()
  overview(@CurrentActor() actor: Actor): Promise<UsageView> {
    return this.usage.overview(actor);
  }

  /** 대화 하나의 비용 (2026-12-01, 대화 머리 · 회차) */
  @Get('chats/:id')
  chat(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ChatCostView> {
    return this.usage.chatCost(actor, ChatIdInput.from(id));
  }
}
