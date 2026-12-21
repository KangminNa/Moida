import { Body, Controller, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { SessionMarkInput } from './session-mark.input';
import { SessionMarkService } from './session-mark.service';
import type { SessionMarksView } from './session-mark.view';

// 계획 칩의 고치기 (C4a, docs/세션.md 10장): 대화 아래 칩의 빼기 · 늘 넣기 · 되돌리기. 주인만
@Controller('api/sessions')
export class SessionMarkController {
  constructor(private readonly marks: SessionMarkService) {}

  /** { requestId, chatId, sessionId, n?, mark } → 그 대화에 지금 걸린 고치기 */
  @Post('plan-marks')
  mark(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<SessionMarksView> {
    return this.marks.mark(actor, SessionMarkInput.from(body));
  }
}
