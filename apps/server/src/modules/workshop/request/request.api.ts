import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor, SameSiteGuard, VersionInput } from '../../platform';
import { RoomIdInput } from '../room/room.input';
import { RequestDecideInput, RequestInput, RequestListInput } from './request.input';
import { RequestQuery } from './request.query';
import { RequestService } from './request.service';
import type { RoomRequestListView, RoomRequestView } from './request.view';

// 회원의 요청 (작업장 W3b, docs/작업장.md 14.2). 작업의 길은 관리자 · 회원이 함께 (댓글 · 기억과 같은 방식)
//   GET  api/rooms/:id/requests             → 관리자: 그 작업의 요청 모두, 회원: 자기 요청
//   POST api/rooms/:id/requests             { requestId, body, itemVersionId? } → 요청 (회원, 요청 권한 이상)
//   POST api/room-requests/:id/withdraw     { version } → 요청 (요청한 회원, 기다리는 것만)
//   GET  api/room-requests?state=&roomId=   → 공간의 요청 (관리자, 승인 화면은 state=pending)
//   POST api/room-requests/:id/approve      { version, note? } → 요청 (관리자, 대화가 열린다: chatId)
//   POST api/room-requests/:id/reject       { version, note? } → 요청 (관리자)
@Controller('api')
@UseGuards(SameSiteGuard)
export class RequestController {
  constructor(
    private readonly query: RequestQuery,
    private readonly service: RequestService,
  ) {}

  @Get('rooms/:id/requests')
  forRoom(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<RoomRequestListView> {
    return this.query.forRoom(actor, RoomIdInput.from(id).id);
  }

  @Post('rooms/:id/requests')
  create(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RoomRequestView> {
    return this.service.create(actor, RoomIdInput.from(id).id, RequestInput.from(body));
  }

  @Post('room-requests/:id/withdraw')
  @HttpCode(200)
  withdraw(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RoomRequestView> {
    return this.service.withdraw(actor, VersionInput.from(id, body));
  }

  @Get('room-requests')
  list(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<RoomRequestListView> {
    return this.query.list(actor, RequestListInput.from(query));
  }

  @Post('room-requests/:id/approve')
  @HttpCode(200)
  approve(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RoomRequestView> {
    return this.service.decide(actor, RequestDecideInput.from(id, body, true));
  }

  @Post('room-requests/:id/reject')
  @HttpCode(200)
  reject(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RoomRequestView> {
    return this.service.decide(actor, RequestDecideInput.from(id, body, false));
  }
}
