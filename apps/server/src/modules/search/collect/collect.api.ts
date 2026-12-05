import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { ReaderGuard } from '../reader/reader.guard';
import { CollectListInput, RequestInput, TopicAddInput, TopicChangeInput } from './collect.input';
import { CollectQuery } from './collect.query';
import { CollectService } from './collect.service';
import type { CollectListView, RequestedView, TopicListView, TopicView } from './collect.view';
import { RequestService } from './request.service';

// 요청 글 (docs/검색.md 13e). 가입한 사람만 (ReaderGuard)
//   POST api/search/requests { requestId, q } → 201 { subscriptionId, collect }.
//        422 already_found(3장 이상 찾힘) · requests_full · collects_full · mail_closed, 429 quota_exceeded
@Controller('api/search/requests')
@UseGuards(ReaderGuard)
export class RequestController {
  constructor(private readonly service: RequestService) {}

  @Post()
  request(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<RequestedView> {
    return this.service.request(actor, RequestInput.from(body));
  }
}

// 수집 · 주제 칸 (콘솔 › 검색 › 수집, docs/검색.md 17장). 관리자만
//   GET   api/search/collects?status=   → { items, today: { daily, request, limit } }
//   GET   api/search/topics             → { items }
//   POST  api/search/topics             { category, region? } → 201 TopicView (바로 active, 있으면 그 칸)
//   PATCH api/search/topics/:id         { status, version }
@Controller('api/search')
export class CollectController {
  constructor(
    private readonly query: CollectQuery,
    private readonly service: CollectService,
  ) {}

  @Get('collects')
  list(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<CollectListView> {
    return this.query.list(actor, CollectListInput.from(raw));
  }

  @Get('topics')
  topics(@CurrentActor() actor: Actor): Promise<TopicListView> {
    return this.query.topics(actor);
  }

  @Post('topics')
  addTopic(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<TopicView> {
    return this.service.addTopic(actor, TopicAddInput.from(body));
  }

  @Patch('topics/:id')
  changeTopic(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TopicView> {
    return this.service.changeTopic(actor, TopicChangeInput.from(id, body));
  }
}
