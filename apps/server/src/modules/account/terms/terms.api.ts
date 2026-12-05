import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { type Actor, CurrentActor, type HttpRequest } from '../../platform';
import { AddTermInput } from './terms.input';
import { TermsQuery } from './terms.query';
import { TermsService } from './terms.service';
import type { TermsNowView, TermView } from './terms.view';

// 회원 약관 · 개인정보처리방침 (docs/작업장.md 12.1)
//   GET  api/members/terms  누구나 (로그인 없이): 지금 판 둘
//   POST api/members/terms  관리자: { requestId, kind, body } → 새 판
@Controller('api/members/terms')
export class TermsController {
  constructor(
    private readonly query: TermsQuery,
    private readonly service: TermsService,
  ) {}

  @Get()
  now(@CurrentActor() actor: Actor, @Req() req: HttpRequest): Promise<TermsNowView> {
    return this.query.now(actor, req.siteSpaceId ?? null);
  }

  @Post()
  add(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<TermView> {
    return this.service.add(actor, AddTermInput.from(body));
  }
}
