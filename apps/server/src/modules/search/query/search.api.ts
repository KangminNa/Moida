import { Controller, Get, Query, Req } from '@nestjs/common';
import { type Actor, CurrentActor, type HttpRequest } from '../../platform';
import { SearchInput, SearchPlace } from './search.input';
import { SearchQuery } from './search.query';
import { SearchService } from './search.service';
import type { SearchPlanView, SearchResultView } from './search.view';

// 검색 (docs/검색.md 13.3): 누구나 GET api/search(공개 카드, 기록), 관리자 GET api/search/plan(시험대, 기록하지 않음)
@Controller('api/search')
export class SearchController {
  constructor(
    private readonly service: SearchService,
    private readonly query: SearchQuery,
  ) {}

  /** ?q=&limit= */
  @Get()
  search(
    @CurrentActor() actor: Actor,
    @Query() raw: unknown,
    @Req() req: HttpRequest,
  ): Promise<SearchResultView> {
    return this.service.search(actor, SearchInput.from(raw), SearchPlace.from(req));
  }

  /** 시험대 ?q=&limit= (관리자만) */
  @Get('plan')
  plan(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<SearchPlanView> {
    return this.query.plan(actor, SearchInput.from(raw));
  }
}
