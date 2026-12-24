import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { ReplyWatchIdInput } from './reply-watch.input';
import { ReplyWatchQuery } from './reply-watch.query';
import { ReplyWatchService } from './reply-watch.service';
import type { ReplyWatchListView, ReplyWatchView } from './reply-watch.view';

// 답장 지켜보기 (V5b 2026-12-24, docs/허브.md 5z-3장): 보기 · 멈추기. 보내기는 여기 없다: 그 컴퓨터 앞의 사람만 누른다
@Controller('api/reply-watches')
export class ReplyWatchController {
  constructor(
    private readonly query: ReplyWatchQuery,
    private readonly service: ReplyWatchService,
  ) {}

  @Get()
  ofChat(@CurrentActor() actor: Actor, @Query('chat') chat: unknown): Promise<ReplyWatchListView> {
    return this.query.ofChat(actor, ReplyWatchIdInput.from(chat).id);
  }

  @Post(':id/stop')
  @HttpCode(200)
  stop(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ReplyWatchView> {
    return this.service.stop(actor, ReplyWatchIdInput.from(id).id);
  }
}
