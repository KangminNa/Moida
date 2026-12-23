import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import {
  type Actor,
  Cookies,
  CurrentActor,
  type HttpRequest,
  type HttpResponse,
} from '../../platform';
import { InviteInput, JoinInput, MemberIdInput } from './member.input';
import { MemberQuery } from './member.query';
import { MemberService } from './member.service';
import {
  type InviteCreatedView,
  type InviteListView,
  type JoinView,
  MemberDoneView,
  type MemberListView,
} from './member.view';
import { WebSession } from './owner';
import { LoggedInView } from './owner.view';

// 팀원 (O5a 2026-12-23, docs/팀.md).
//   GET  api/members                     팀원 목록 (로그인한 사람)
//   GET · POST api/members/invites       쓰지 않은 초대 · 새 초대 (관리자)
//   POST api/members/invites/:id/cancel · api/members/:id/remove   (관리자)
//   GET · POST api/join/:token           초대받은 사람: 어느 팀인지 · 가입하고 로그인
@Controller('api')
export class MemberController {
  constructor(
    private readonly query: MemberQuery,
    private readonly service: MemberService,
  ) {}

  @Get('members')
  list(@CurrentActor() actor: Actor): Promise<MemberListView> {
    return this.query.list(actor);
  }

  @Get('members/invites')
  invites(@CurrentActor() actor: Actor): Promise<InviteListView> {
    return this.query.invites(actor);
  }

  @Post('members/invites')
  async invite(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<InviteCreatedView> {
    return (await this.service.invite(actor, InviteInput.from(body))).view();
  }

  @HttpCode(200)
  @Post('members/invites/:id/cancel')
  async cancel(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<MemberDoneView> {
    await this.service.cancel(actor, MemberIdInput.from(id));
    return new MemberDoneView();
  }

  @HttpCode(200)
  @Post('members/:id/remove')
  async remove(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<MemberDoneView> {
    await this.service.remove(actor, MemberIdInput.from(id));
    return new MemberDoneView();
  }

  @Get('join/:token')
  team(@CurrentActor() actor: Actor, @Param('token') token: string): Promise<JoinView> {
    return this.query.join(actor, token);
  }

  @Post('join/:token')
  async join(
    @CurrentActor() actor: Actor,
    @Param('token') token: string,
    @Body() body: unknown,
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<LoggedInView> {
    const session = await this.service.join(
      actor,
      JoinInput.from(token, body),
      req.ip ?? '',
      String(req.headers['user-agent'] ?? ''),
    );
    Cookies.set(res, req, WebSession.COOKIE, session.token ?? '', WebSession.COOKIE_SECONDS);
    return new LoggedInView();
  }
}
