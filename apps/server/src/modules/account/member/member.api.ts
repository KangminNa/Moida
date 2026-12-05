import { Body, Controller, Delete, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import {
  type Actor,
  Cookies,
  CurrentActor,
  type HttpRequest,
  type HttpResponse,
  SameSiteGuard,
} from '../../platform';
import { MemberCodeInput, MemberPlace, MemberVerifyInput } from './member.input';
import { MemberQuery } from './member.query';
import { MemberService } from './member.service';
import type { MembersAdminView, MemberView } from './member.view';
import { MemberSession } from './member-session';

// 회원 가입 · 로그인 (docs/작업장.md 12.1). 기본 도메인에서만 (MemberPlace: siteSpaceId가 없으면 404)
//   POST   api/members/code    { email } → 204 (늘 같음)
//   POST   api/members/verify  { email, code, agree? } → 200 { email, joinedAt } + 쿠키. 처음인데 동의가 없으면 422 consent_required
//   GET    api/members/me      회원: 주소 · 가입한 때 (검색의 남은 횟수는 api/search/me)
//   POST   api/members/logout  204
//   DELETE api/members/me      탈퇴 204 (주소를 지우고 모든 로그인을 끝낸다)
//   GET    api/members/admin   관리자: 가입 수 · 최근 가입
@Controller('api/members')
@UseGuards(SameSiteGuard)
export class MemberController {
  constructor(
    private readonly service: MemberService,
    private readonly query: MemberQuery,
  ) {}

  @Post('code')
  @HttpCode(204)
  code(@Body() body: unknown, @Req() req: HttpRequest): void {
    this.service.sendCode(MemberPlace.from(req), MemberCodeInput.from(body));
  }

  @Post('verify')
  @HttpCode(200)
  async verify(
    @Body() body: unknown,
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<MemberView> {
    const [member, session] = await this.service.verify(
      MemberPlace.from(req),
      MemberVerifyInput.from(body),
    );
    Cookies.set(res, req, MemberSession.COOKIE, session.token ?? '', MemberSession.COOKIE_SECONDS);
    return member.view();
  }

  @Get('me')
  me(@CurrentActor() actor: Actor): Promise<MemberView> {
    return this.query.me(actor);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<void> {
    await this.service.logout(Cookies.read(req, MemberSession.COOKIE));
    Cookies.clear(res, req, MemberSession.COOKIE);
  }

  @Delete('me')
  @HttpCode(204)
  async leave(
    @CurrentActor() actor: Actor,
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<void> {
    await this.service.leave(actor);
    Cookies.clear(res, req, MemberSession.COOKIE);
  }

  @Get('admin')
  admin(@CurrentActor() actor: Actor): Promise<MembersAdminView> {
    return this.query.admin(actor);
  }
}
