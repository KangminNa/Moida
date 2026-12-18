import { Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  type Actor,
  Cookies,
  CrossSiteEntry,
  CurrentActor,
  DomainError,
  type HttpRequest,
  type HttpResponse,
} from '../../platform';
import { EnterInput } from './enter-ticket.input';
import { EnterTicketService } from './enter-ticket.service';
import { EnterTicketView } from './enter-ticket.view';
import { WebSession } from './owner';

// 허브 앱의 콘솔 바로 들어가기 (2026-12-18, docs/허브.md 5f장).
//   POST api/auth/enter-tickets   허브 기기 토큰으로 60초짜리 1회용 입장권 받기
//   GET  api/auth/enter           앱 창이 여는 곳: 입장권을 쓰고 로그인 쿠키를 심은 뒤 돌아갈 곳으로
@Controller('api/auth')
export class EnterTicketController {
  constructor(private readonly tickets: EnterTicketService) {}

  @HttpCode(200)
  @Post('enter-tickets')
  async issue(@CurrentActor() actor: Actor): Promise<EnterTicketView> {
    return this.tickets.issue(actor);
  }

  /** 브라우저가 직접 여는 주소라 실패도 JSON 대신 로그인 화면으로 (/login?error=…) */
  @CrossSiteEntry()
  @Get('enter')
  async enter(
    @CurrentActor() actor: Actor,
    @Req() req: HttpRequest,
    @Res() res: HttpResponse,
  ): Promise<void> {
    try {
      const input = EnterInput.from(req.query);
      const session = await this.tickets.enter(
        actor,
        input.ticket,
        req.ip ?? '',
        String(req.headers['user-agent'] ?? ''),
      );
      if (session)
        Cookies.set(res, req, WebSession.COOKIE, session.token ?? '', WebSession.COOKIE_SECONDS);
      res.redirect(302, input.returnTo);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      res.redirect(302, `/login?error=${encodeURIComponent(error.message)}`);
    }
  }
}
