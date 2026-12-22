import { Body, Controller, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { SessionPrefInput } from './session-pref.input';
import { SessionPrefService } from './session-pref.service';
import type { SessionPrefView } from './session-pref.view';

// 지난 세션을 고르는 방법 (C5a, docs/세션.md 10장): 세션 화면의 계획 성적 카드에서 바꾼다. 주인만
@Controller('api/sessions')
export class SessionPrefController {
  constructor(private readonly prefs: SessionPrefService) {}

  /** { requestId, choose: model · score } → 지금 값 */
  @Post('plan-prefs')
  put(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<SessionPrefView> {
    return this.prefs.put(actor, SessionPrefInput.from(body));
  }
}
