import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor, SameSiteGuard, VersionInput } from '../../platform';
import { RoomIdInput } from '../room/room.input';
import { BriefAddInput, BriefSettleInput } from './brief.input';
import { BriefQuery } from './brief.query';
import { BriefService } from './brief.service';
import type { BriefLineView, BriefView } from './brief.view';

// 작업 기억 (작업장 W3a, docs/작업장.md 14.1). 읽기는 주인 · 참여한 회원, 쓰기는 주인만 (Service 첫 줄)
//   GET  api/rooms/:id/brief                  → 끝내지 않은 줄 · 최근에 끝낸 줄 · 쓴 양
//   POST api/rooms/:id/brief                  { requestId, section, body } → 줄
//   POST api/brief-lines/:id/end              { version } → 줄
//   POST api/brief-lines/:id/proposal         { version, accept } → 줄 (에이전트의 끝낼 것 제안 정하기)
@Controller('api')
@UseGuards(SameSiteGuard)
export class BriefController {
  constructor(
    private readonly query: BriefQuery,
    private readonly service: BriefService,
  ) {}

  @Get('rooms/:id/brief')
  read(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<BriefView> {
    return this.query.forRoom(actor, RoomIdInput.from(id).id);
  }

  @Post('rooms/:id/brief')
  add(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<BriefLineView> {
    return this.service.add(actor, RoomIdInput.from(id).id, BriefAddInput.from(body));
  }

  @Post('brief-lines/:id/end')
  @HttpCode(200)
  end(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<BriefLineView> {
    return this.service.end(actor, VersionInput.from(id, body));
  }

  @Post('brief-lines/:id/proposal')
  @HttpCode(200)
  settle(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<BriefLineView> {
    return this.service.settle(actor, BriefSettleInput.from(id, body));
  }
}
