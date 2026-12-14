import { Controller, Get } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { OidcQuery } from './oidc.query';
import type { OidcStatusView } from './oidc.view';

// Penpot 로그인 점검 (설정 › Penpot): 로그인이 실패하는 까닭을 화면에서 볼 수 있게
@Controller('api/oidc-status')
export class OidcStatusController {
  constructor(private readonly oidc: OidcQuery) {}

  @Get()
  read(@CurrentActor() actor: Actor): Promise<OidcStatusView> {
    return this.oidc.status(actor);
  }
}
