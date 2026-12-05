import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor, SameSiteGuard, VersionInput } from '../../platform';
import { RoomIdInput } from '../room/room.input';
import { PublishDecideInput, PublishInput, PublishListInput } from './publish.input';
import { PublishQuery } from './publish.query';
import { PublishService } from './publish.service';
import type { PublishListView, PublishPlacesView, PublishView } from './publish.view';

// 발행 계획 (작업장 W4c, docs/작업장.md 15.3). 작업의 길은 관리자 · 회원이 함께 (요청과 같은 방식)
//   GET  api/rooms/:id/publishes          → 작업의 계획 (보기 이상, 보낼 곳의 이름은 관리자만)
//   POST api/rooms/:id/publishes          { requestId, itemVersionId, subject, intro?, place? } → 계획 (편집 이상, place는 관리자만)
//   POST api/publishes/:id/withdraw       { version } → 계획 (올린 사람 · 관리자, 기다리는 것만)
//   GET  api/publishes?state=             → 공간의 계획 (관리자, 승인 화면은 state=pending)
//   GET  api/publish-places               → 보낼 수 있는 구독 흐름 · 받는 사람 수 · 메일 (관리자)
//   POST api/publishes/:id/approve        { version, place?, note? } → 계획 (관리자, 구독 메일 회차가 생겨 바로 보내기 시작)
//   POST api/publishes/:id/reject         { version, note? } → 계획 (관리자)
@Controller('api')
@UseGuards(SameSiteGuard)
export class PublishController {
  constructor(
    private readonly query: PublishQuery,
    private readonly service: PublishService,
  ) {}

  @Get('rooms/:id/publishes')
  forRoom(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<PublishListView> {
    return this.query.forRoom(actor, RoomIdInput.from(id).id);
  }

  @Post('rooms/:id/publishes')
  create(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PublishView> {
    return this.service.create(actor, RoomIdInput.from(id).id, PublishInput.from(body));
  }

  @Post('publishes/:id/withdraw')
  @HttpCode(200)
  withdraw(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PublishView> {
    return this.service.withdraw(actor, VersionInput.from(id, body));
  }

  @Get('publishes')
  list(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<PublishListView> {
    return this.query.list(actor, PublishListInput.from(query));
  }

  @Get('publish-places')
  places(@CurrentActor() actor: Actor): Promise<PublishPlacesView> {
    return this.query.places(actor);
  }

  @Post('publishes/:id/approve')
  @HttpCode(200)
  approve(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PublishView> {
    return this.service.decide(actor, PublishDecideInput.from(id, body, true));
  }

  @Post('publishes/:id/reject')
  @HttpCode(200)
  reject(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PublishView> {
    return this.service.decide(actor, PublishDecideInput.from(id, body, false));
  }
}
