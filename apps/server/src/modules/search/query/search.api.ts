import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { ReaderGuard } from '../reader/reader.guard';
import { SearchInput } from './search.input';
import { SearchQuery } from './search.query';
import { SearchService } from './search.service';
import type { SearchPlanView, SearchResultView } from './search.view';

// 검색 (docs/검색.md 13.3 · 13b): 가입한 사람 · 관리자 GET api/search(기록, 글 · 남은 횟수, 로그인 안 했으면 401 login_required),
// 관리자 GET api/search/plan(시험대, 기록하지 않음)
@Controller('api/search')
@UseGuards(ReaderGuard)
export class SearchController {
  constructor(
    private readonly service: SearchService,
    private readonly query: SearchQuery,
  ) {}

  /** ?q=&limit= */
  @Get()
  search(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<SearchResultView> {
    return this.service.search(actor, SearchInput.from(raw));
  }

  /** 시험대 ?q=&limit= (관리자만) */
  @Get('plan')
  plan(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<SearchPlanView> {
    return this.query.plan(actor, SearchInput.from(raw));
  }
}
