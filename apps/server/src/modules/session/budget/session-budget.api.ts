import { Body, Controller, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { SessionBudgetInput } from './session-budget.input';
import { SessionBudgetService } from './session-budget.service';
import type { SessionBudgetView } from './session-budget.view';

// 지난 세션 묶음의 글자 예산 (C4b, docs/세션.md 10장): 세션 화면의 계획 성적 카드에서 바꾼다. 주인만
@Controller('api/sessions')
export class SessionBudgetController {
  constructor(private readonly budgets: SessionBudgetService) {}

  /** { requestId, for: chat · code · browser, budget } → 지금 값 */
  @Post('plan-budgets')
  put(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<SessionBudgetView> {
    return this.budgets.put(actor, SessionBudgetInput.from(body));
  }
}
