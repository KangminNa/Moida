import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor, SameSiteGuard } from '../../platform';
import { RoomIdInput } from '../room/room.input';
import { RoomKeyInput } from './room-key.input';
import { RoomKeyQuery } from './room-key.query';
import { RoomKeyService } from './room-key.service';
import type { RoomKeyListView, RoomKeyMadeView, RoomKeyView } from './room-key.view';

// 참여자의 AI 토큰 (작업장 W3d, docs/작업장.md 14.4)
//   GET  api/rooms/:id/keys          → 살아 있는 토큰 (회원: 자기 것, 관리자: 모두)
//   POST api/rooms/:id/keys          { requestId, label } → 201 { key, token, mcpUrl } (회원, 편집 권한 이상. 원문은 이 응답에 한 번)
//   POST api/room-keys/:id/revoke    → 끊은 토큰 (회원: 자기 것, 관리자: 모두)
@Controller('api')
@UseGuards(SameSiteGuard)
export class RoomKeyController {
  constructor(
    private readonly query: RoomKeyQuery,
    private readonly service: RoomKeyService,
  ) {}

  @Get('rooms/:id/keys')
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<RoomKeyListView> {
    return this.query.list(actor, RoomIdInput.from(id).id);
  }

  @Post('rooms/:id/keys')
  create(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RoomKeyMadeView> {
    return this.service.create(actor, RoomIdInput.from(id).id, RoomKeyInput.from(body));
  }

  @Post('room-keys/:id/revoke')
  @HttpCode(200)
  revoke(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<RoomKeyView> {
    return this.service.revoke(actor, RoomIdInput.from(id).id);
  }
}
