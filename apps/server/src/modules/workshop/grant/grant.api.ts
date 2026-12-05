import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { RoomQuery } from '../room/room.query';
import type {
  GrantLineView,
  GrantListView,
  InviteSentView,
  JoinLinkOpenedView,
} from '../room/room.view';
import {
  GrantChangeInput,
  GrantDecideInput,
  GrantListInput,
  InviteInput,
  JoinLinkInput,
  LinkIdInput,
} from './grant.input';
import { GrantService } from './grant.service';

// 참여 · 주인 (docs/작업장.md 12.4). 관리자만
//   GET    api/grants?project=|room=      → { items }. ?state=requested면 청한 참여만 (대상 없이 공간 전체)
//   POST   api/grants                     { requestId, projectId | roomId, email, role } → 201 { grant, link, mailed }.
//                                         같은 주소의 받지 않은 초대가 있으면 409 already_invited
//   PATCH  api/grants/:id                 { version, role?, remove? }
//   POST   api/grants/:id/approve|reject  { version }. 이미 정했으면 409 already_decided
@Controller('api/grants')
export class GrantController {
  constructor(
    private readonly rooms: RoomQuery,
    private readonly service: GrantService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<GrantListView> {
    const req = GrantListInput.from(raw);
    return this.rooms.grants(actor, req);
  }

  @Post()
  invite(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<InviteSentView> {
    return this.service.invite(actor, InviteInput.from(body));
  }

  @Patch(':id')
  change(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<GrantLineView> {
    return this.service.change(actor, GrantChangeInput.from(id, body));
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<GrantLineView> {
    return this.service.decide(actor, GrantDecideInput.from(id, body, true));
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<GrantLineView> {
    return this.service.decide(actor, GrantDecideInput.from(id, body, false));
  }
}

// 참여 링크 (docs/작업장.md 12.4). 관리자만
//   POST   api/join-links      { projectId | roomId, role } → 201 { id, role, expiresAt, link } (앞 링크는 꺼진다)
//   DELETE api/join-links/:id  204
@Controller('api/join-links')
export class JoinLinkController {
  constructor(private readonly service: GrantService) {}

  @Post()
  open(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<JoinLinkOpenedView> {
    return this.service.openLink(actor, JoinLinkInput.from(body));
  }

  @Delete(':id')
  @HttpCode(204)
  close(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<void> {
    return this.service.closeLink(actor, LinkIdInput.from(id));
  }
}
