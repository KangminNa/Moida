import { Body, Controller, Put, Req } from '@nestjs/common';
import { type Actor, Cookies, CurrentActor, type HttpRequest } from '../../platform';
import { WebSession } from './owner';
import { OwnerEmailInput } from './owner.input';
import type { OwnerView } from './owner.view';
import { OwnerMailService } from './owner-mail.service';

// 로그인 메일 바꾸기 (아이디로 만든 계정을 메일로 옮기기). 메일 인증코드 길은 2026-12-16에 지웠다.
//   PUT  api/auth/email  { email, password }   지금 비밀번호가 맞으면 바꾼다
@Controller('api/auth')
export class OwnerMailController {
  constructor(private readonly service: OwnerMailService) {}

  @Put('email')
  async email(
    @CurrentActor() actor: Actor,
    @Body() body: unknown,
    @Req() req: HttpRequest,
  ): Promise<OwnerView> {
    const owner = await this.service.changeEmail(
      actor,
      Cookies.read(req, WebSession.COOKIE),
      OwnerEmailInput.from(body),
      req.ip ?? '',
    );
    return owner.view();
  }
}
