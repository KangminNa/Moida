import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { type Actor, CurrentActor, type HttpResponse, SameSiteGuard } from '../../platform';
import { QuotaQuery } from '../quota/quota.query';
import { ClickService } from './click.service';
import { ClickInput, SearchInput } from './search.input';
import { SearchQuery } from './search.query';
import { SearchService } from './search.service';
import type { ReaderMeView, SearchPlanView, SearchResultView } from './search.view';

// 검색 (docs/검색.md 13.3 · 13b): 가입한 사람 · 관리자 POST api/search { q, limit }(기록, 글 · 남은 횟수, 로그인 안 했으면 401 login_required),
// 관리자 GET api/search/plan(시험대, 기록하지 않음), 회원 GET api/search/me(주소 · 남은 횟수, 작업장 W1a)
@Controller('api/search')
@UseGuards(SameSiteGuard)
export class SearchController {
  constructor(
    private readonly service: SearchService,
    private readonly query: SearchQuery,
    private readonly quota: QuotaQuery,
  ) {}

  /** { q, limit }: 기록 · 횟수 · 글 일을 남기므로 POST (GET 정리 G3, 2026-12-06) */
  @Post()
  @HttpCode(200)
  search(@CurrentActor() actor: Actor, @Body() raw: unknown): Promise<SearchResultView> {
    return this.service.search(actor, SearchInput.from(raw));
  }

  /** 내 정보 (회원) */
  @Get('me')
  me(@CurrentActor() actor: Actor): Promise<ReaderMeView> {
    return this.quota.me(actor);
  }

  /** 시험대 ?q=&limit= (관리자만) */
  @Get('plan')
  plan(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<SearchPlanView> {
    return this.query.plan(actor, SearchInput.from(raw));
  }
}

// 출처 링크 (docs/검색.md 13c): 누구나, 그 검색의 모집단에 든 카드의 주소로 302. 처음 누름만 센다 (시범의 신호)
@Controller('api/search/go')
export class SearchGoController {
  constructor(private readonly clicks: ClickService) {}

  @Get(':queryId/:cardId')
  async go(
    @CurrentActor() actor: Actor,
    @Param('queryId') queryId: string,
    @Param('cardId') cardId: string,
    @Res() res: HttpResponse,
  ): Promise<void> {
    res.redirect(302, await this.clicks.go(actor, ClickInput.from(queryId, cardId)));
  }
}
