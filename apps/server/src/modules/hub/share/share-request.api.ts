import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import type { HubView } from '../computer/hub.view';
import { HubShareService } from './hub-share.service';
import {
  ShareAllowInput,
  ShareAskInput,
  ShareRequestIdInput,
  ShareSendInput,
} from './share-request.input';
import { ShareRequestQuery } from './share-request.query';
import type { ShareRequestListView, ShareRequestView } from './share-request.view';

// 허락 요청 (O5b 2026-12-23, docs/팀.md 7장): 요청하기 · 보내기는 쓰려는 사람이, 허락 · 거절은 컴퓨터의 주인이
@Controller('api')
export class ShareRequestController {
  constructor(
    private readonly service: HubShareService,
    private readonly query: ShareRequestQuery,
  ) {}

  @Get('share-requests')
  ofChat(
    @CurrentActor() actor: Actor,
    @Query('chat') chat: unknown,
  ): Promise<ShareRequestListView> {
    return this.query.ofChat(actor, ShareRequestIdInput.from(chat).id);
  }

  @Post('hubs/:id/share-requests')
  ask(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ShareRequestView> {
    return this.service.ask(actor, ShareAskInput.from(id, body));
  }

  @Post('share-requests/:id/send')
  @HttpCode(200)
  send(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ShareRequestView> {
    return this.service.send(actor, ShareSendInput.from(id, body));
  }

  @Post('share-requests/:id/allow')
  @HttpCode(200)
  allow(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HubView> {
    return this.service.allow(actor, ShareAllowInput.from(id, body));
  }

  @Post('share-requests/:id/deny')
  @HttpCode(200)
  deny(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<HubView> {
    return this.service.deny(actor, ShareRequestIdInput.from(id).id);
  }
}
