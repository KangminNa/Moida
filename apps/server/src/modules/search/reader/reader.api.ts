import { Body, Controller, Delete, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import {
  type Actor,
  Cookies,
  CurrentActor,
  type HttpRequest,
  type HttpResponse,
} from '../../platform';
import type { ReaderMeView } from '../query/search.view';
import { ReaderGuard } from './reader.guard';
import { ReaderCodeInput, ReaderPlace, ReaderVerifyInput } from './reader.input';
import { ReaderQuery } from './reader.query';
import { ReaderService } from './reader.service';
import type { ReadersAdminView, ReaderView } from './reader.view';
import { ReaderSession } from './reader-session';

// 검색의 가입 · 로그인 (docs/검색.md 13b). 기본 도메인에서만 (ReaderPlace: siteSpaceId가 없으면 404)
//   POST   api/readers/code    { email } → 204 (늘 같음)
//   POST   api/readers/verify  { email, code, agree? } → 200 { email, joinedAt } + 쿠키. 처음인데 동의가 없으면 422 consent_required
//   GET    api/readers/me      가입한 사람: 주소 · 남은 횟수
//   POST   api/readers/logout  204
//   DELETE api/readers/me      탈퇴 204 (주소를 지우고 모든 로그인을 끝낸다)
//   GET    api/readers/admin   관리자: 가입 수 · 최근 가입
@Controller('api/readers')
@UseGuards(ReaderGuard)
export class ReaderController {
  constructor(
    private readonly service: ReaderService,
    private readonly query: ReaderQuery,
  ) {}

  @Post('code')
  @HttpCode(204)
  code(@Body() body: unknown, @Req() req: HttpRequest): void {
    this.service.sendCode(ReaderPlace.from(req), ReaderCodeInput.from(body));
  }

  @Post('verify')
  @HttpCode(200)
  async verify(
    @Body() body: unknown,
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<ReaderView> {
    const [reader, session] = await this.service.verify(
      ReaderPlace.from(req),
      ReaderVerifyInput.from(body),
    );
    Cookies.set(res, req, ReaderSession.COOKIE, session.token ?? '', ReaderSession.COOKIE_SECONDS);
    return reader.view();
  }

  @Get('me')
  me(@CurrentActor() actor: Actor): Promise<ReaderMeView> {
    return this.query.me(actor);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<void> {
    await this.service.logout(Cookies.read(req, ReaderSession.COOKIE));
    Cookies.clear(res, req, ReaderSession.COOKIE);
  }

  @Delete('me')
  @HttpCode(204)
  async leave(
    @CurrentActor() actor: Actor,
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<void> {
    await this.service.leave(actor);
    Cookies.clear(res, req, ReaderSession.COOKIE);
  }

  @Get('admin')
  admin(@CurrentActor() actor: Actor): Promise<ReadersAdminView> {
    return this.query.admin(actor);
  }
}
