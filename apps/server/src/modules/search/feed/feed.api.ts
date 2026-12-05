import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { FeedAddInput, FeedChangeInput, FeedIdInput } from './feed.input';
import { FeedQuery } from './feed.query';
import { FeedService } from './feed.service';
import type { FeedListView, FeedRunView, FeedView } from './feed.view';

// API 수집 (콘솔 › 검색 › 수집, docs/검색.md 13f). 관리자만
//   GET   api/search/feeds            → { items }
//   POST  api/search/feeds            { requestId, topicId, name, url, key?, itemsPath, fields, kind, sourceName, license } → 201 FeedView
//         422 key_missing(주소에 {key}가 있는데 키가 없음)
//   PATCH api/search/feeds/:id        { version, status?, (칸들)?, key? } → FeedView
//   POST  api/search/feeds/:id/run    → { feed, saved, duplicate, skipped, error }
@Controller('api/search/feeds')
export class FeedController {
  constructor(
    private readonly query: FeedQuery,
    private readonly service: FeedService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<FeedListView> {
    return this.query.list(actor);
  }

  @Post()
  add(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<FeedView> {
    return this.service.add(actor, FeedAddInput.from(body));
  }

  @Patch(':id')
  change(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<FeedView> {
    return this.service.change(actor, FeedChangeInput.from(id, body));
  }

  @Post(':id/run')
  run(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<FeedRunView> {
    return this.service.run(actor, FeedIdInput.from(id));
  }
}
