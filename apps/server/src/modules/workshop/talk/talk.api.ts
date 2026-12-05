import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor, SameSiteGuard } from '../../platform';
import type { RoomTalkView } from '../../task';
import { RoomIdInput } from '../room/room.input';
import { TalkInput } from './talk.input';
import { TalkQuery } from './talk.query';
import { TalkService } from './talk.service';

// 회원의 대화 (작업장 W3c, docs/작업장.md 14.3). 대화 권한 이상의 회원만 (관리자는 콘솔의 대화, 그 밖 403).
// 참여하지 않았거나 보관한 작업은 404
//   GET  api/rooms/:id/talk  → { chatId, lines: [{ from, text, at }], busy, closed }
//   POST api/rooms/:id/talk  { requestId, text ≤ 2000 } → 같은 모양. 닫혔으면 422 talk_closed · talk_no_engine · talk_budget
@Controller('api/rooms/:id/talk')
@UseGuards(SameSiteGuard)
export class TalkController {
  constructor(
    private readonly query: TalkQuery,
    private readonly service: TalkService,
  ) {}

  @Get()
  read(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<RoomTalkView> {
    return this.query.read(actor, RoomIdInput.from(id).id);
  }

  @Post()
  @HttpCode(200)
  async send(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RoomTalkView> {
    const room = RoomIdInput.from(id).id;
    await this.service.send(actor, room, TalkInput.from(body));
    return this.query.read(actor, room);
  }
}
