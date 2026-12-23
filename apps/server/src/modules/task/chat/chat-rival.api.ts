import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import type { ChatView } from './chat.view';
import { PickRivalInput, RivalTurnInput } from './chat-rival.input';
import { ChatRivalQuery } from './chat-rival.query';
import { ChatRivalService } from './chat-rival.service';
import type { ChatRivalsView } from './chat-rival.view';

// 같은 일을 맡긴 후보들 (O4b, docs/허브.md 5t). 맡기는 것은 POST /api/chats · :id/messages의 rivals. 관리자만
@Controller('api/chats/:id/rivals/:turn')
export class ChatRivalController {
  constructor(
    private readonly query: ChatRivalQuery,
    private readonly service: ChatRivalService,
  ) {}

  @Get()
  get(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('turn') turn: string,
  ): Promise<ChatRivalsView> {
    return this.query.get(actor, RivalTurnInput.from(id, turn));
  }

  /** 끝낸 후보들의 테스트를 모두 다시 돌린다 (O4c) */
  @Post('check')
  @HttpCode(200)
  check(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('turn') turn: string,
  ): Promise<ChatRivalsView> {
    return this.service.recheck(actor, RivalTurnInput.from(id, turn));
  }

  @Post('pick')
  @HttpCode(200)
  async pick(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('turn') turn: string,
    @Body() body: unknown,
  ): Promise<ChatView> {
    return (await this.service.pick(actor, PickRivalInput.from(id, turn, body))).view();
  }
}
