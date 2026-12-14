import { Body, Controller, Get, Header, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  type Actor,
  CrossSiteEntry,
  CurrentActor,
  type HttpRequest,
  type HttpResponse,
} from '../../platform';
import { OidcAuthorizeInput, OidcBearerInput, OidcTokenInput } from './oidc.input';
import { OidcQuery } from './oidc.query';
import { OidcService } from './oidc.service';
import type { OidcDiscoveryView, OidcJwksView, OidcTokenView, OidcUserView } from './oidc.view';

// OIDC 제공자 (docs/작업장.md 13.7, W2c): Penpot이 Moida 계정으로 로그인한다. issuer는 <사이트>/oidc
// (기기 연결의 /oauth/*와 섞지 않는다). 경로는 OIDC 표준이라 /api 아래가 아니다
@Controller('oidc')
export class OidcController {
  constructor(
    private readonly oidc: OidcQuery,
    private readonly service: OidcService,
  ) {}

  @Get('.well-known/openid-configuration')
  discovery(@CurrentActor() actor: Actor): Promise<OidcDiscoveryView> {
    return this.oidc.discovery(actor);
  }

  @Get('jwks')
  jwks(@CurrentActor() actor: Actor): Promise<OidcJwksView> {
    return this.service.jwks(actor);
  }

  @CrossSiteEntry()
  @Get('authorize')
  async authorize(
    @CurrentActor() actor: Actor,
    @Req() req: HttpRequest,
    @Res() res: HttpResponse,
  ): Promise<void> {
    const input = OidcAuthorizeInput.from(req.query, req.originalUrl ?? '/oidc/authorize');
    res.redirect(302, await this.service.authorize(actor, input));
  }

  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Post('token')
  token(
    @CurrentActor() actor: Actor,
    @Req() req: HttpRequest,
    @Body() body: unknown,
  ): Promise<OidcTokenView> {
    return this.service.token(actor, OidcTokenInput.from(body, req.headers.authorization));
  }

  @Header('Cache-Control', 'no-store')
  @Get('userinfo')
  user(@CurrentActor() actor: Actor, @Req() req: HttpRequest): Promise<OidcUserView> {
    return this.oidc.user(actor, OidcBearerInput.from(req.headers.authorization));
  }
}
