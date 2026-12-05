import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import {
  type Actor,
  CrossSiteEntry,
  CurrentActor,
  DomainError,
  Forbidden,
  type HttpRequest,
  type HttpResponse,
  VersionInput,
} from '../../platform';
import { OAuthCallbackInput, OAuthClientInput } from '../external-tool/external-tool.input';
import type { OAuthStartView } from '../external-tool/external-tool.view';
import { OAuthStop } from '../external-tool/oauth-grant.policy';
import { ApiConnectorOAuthService } from './api-connector-oauth.service';

// API 커넥터의 OAuth 로그인 (2026-11-29, 관리자만). MCP 커넥터의 로그인(ExternalToolOAuthController)과 같은 모양이다.
//   POST api/api-connectors/:id/oauth/client { version, clientId, clientSecret? } → 204: 미리 등록한 클라이언트
//   POST api/api-connectors/:id/oauth/start { version } → { url }: 브라우저가 같은 탭으로 연다
//   GET  api/api-connectors/oauth/callback?code&state[&iss]: 로그인 서버가 돌려보내는 곳. 결과를 커넥터 화면으로:
//        ?api_connected=<id> · ?oauth_error=<까닭>. 관리자가 아니면 돌려보내지 않고 403
@Controller('api/api-connectors')
export class ApiConnectorOAuthController {
  /** 돌려보낼 화면 (웹의 커넥터 메뉴) */
  static readonly SCREEN = '/admin/external-tools';

  constructor(private readonly oauth: ApiConnectorOAuthService) {}

  @Post(':id/oauth/client')
  @HttpCode(204)
  client(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<void> {
    return this.oauth.setClient(actor, OAuthClientInput.from(id, body));
  }

  @Post(':id/oauth/start')
  @HttpCode(200)
  start(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<OAuthStartView> {
    return this.oauth.start(actor, VersionInput.from(id, body));
  }

  @CrossSiteEntry()
  @Get('oauth/callback')
  async callback(
    @CurrentActor() actor: Actor,
    @Req() req: HttpRequest,
    @Res() res: HttpResponse,
  ): Promise<void> {
    const screen = ApiConnectorOAuthController.SCREEN;
    try {
      const id = await this.oauth.finish(actor, OAuthCallbackInput.from(req.query));
      res.redirect(302, `${screen}?api_connected=${id}`);
    } catch (error) {
      if (!(error instanceof DomainError) || error instanceof Forbidden) throw error;
      res.redirect(302, `${screen}?oauth_error=${OAuthStop.reasonOf(error)}`);
    }
  }
}
