import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor, SameSiteGuard } from '../../platform';
import { TokenInput } from '../grant/grant.input';
import { JoinService } from '../grant/join.service';
import { RoomIdInput } from '../room/room.input';
import { RoomQuery } from '../room/room.query';
import type { JoinResultView, MemberRoomListView, MemberRoomView } from '../room/room.view';

// 회원의 작업 (docs/작업장.md 12.5). 회원 로그인(account ActorGuard의 MemberActor), 아니면 401 login_required.
// 쓰기는 같은 사이트에서만 (SameSiteGuard). 참여하지 않은 작업은 404
//   POST api/w/invites/accept  { token } → { grantId, state: active, … }. 끝남 · 씀 · 다른 주소면 404
//   POST api/w/join            { token } → { grantId, state: requested, … } (주인 승인을 기다린다). 이미 참여 · 청함 409
//   GET  api/w/rooms           → { items: [{ room, role }] }
//   GET  api/w/rooms/:id       → { room, role }
@Controller('api/w')
@UseGuards(SameSiteGuard)
export class WorkshopMemberController {
  constructor(
    private readonly rooms: RoomQuery,
    private readonly joins: JoinService,
  ) {}

  @Post('invites/accept')
  @HttpCode(200)
  accept(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<JoinResultView> {
    return this.joins.accept(actor, TokenInput.from(body));
  }

  @Post('join')
  @HttpCode(200)
  join(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<JoinResultView> {
    return this.joins.join(actor, TokenInput.from(body));
  }

  @Get('rooms')
  mine(@CurrentActor() actor: Actor): Promise<MemberRoomListView> {
    return this.rooms.mine(actor);
  }

  @Get('rooms/:id')
  one(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<MemberRoomView> {
    return this.rooms.forMember(actor, RoomIdInput.from(id).id);
  }
}
