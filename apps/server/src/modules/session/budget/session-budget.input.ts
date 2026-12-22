import { type PackFor, PlanPack } from '@moida/transcript';
import { BaseRequest } from '../../platform';
import { SessionPlanInput } from '../plan/session-plan.input';

/** POST api/sessions/plan-budgets { requestId, for: chat · code · browser, budget } (C4b). 정한 단계 가운데서만 */
export class SessionBudgetInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly kind: PackFor,
    readonly budget: number,
  ) {
    super();
  }

  static from(raw: unknown): SessionBudgetInput {
    return BaseRequest.read(raw, (f) => {
      const kind = f.text('for', 20) as PackFor;
      if (!SessionPlanInput.FOR.includes(kind))
        f.reject('for', `${SessionPlanInput.FOR.join(' · ')} 중 하나예요`);
      const budget = f.integer('budget', PlanPack.MIN, PlanPack.MAX);
      const steps = PlanPack.STEPS[kind] ?? [];
      if (!steps.includes(budget)) f.reject('budget', `${steps.join(' · ')} 중 하나예요`);
      return new SessionBudgetInput(f.requestId(), kind, budget);
    });
  }
}
