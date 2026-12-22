import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, Idempotency } from '../../platform';
import { SessionBudget } from './session-budget';
import type { SessionBudgetInput } from './session-budget.input';
import { SessionBudgetQuery } from './session-budget.query';
import { SessionBudgetRepository } from './session-budget.repository';
import type { SessionBudgetView } from './session-budget.view';

// 지난 세션 묶음의 글자 예산 바꾸기 (C4b, docs/세션.md 10장). 주인만. 다음 계획부터 쓴다. 같은 requestId는 한 번만
@Injectable()
export class SessionBudgetService extends BaseService {
  private static readonly ACTION = 'session_plan_budget';

  constructor(
    db: Database,
    private readonly budgets: SessionBudgetQuery,
  ) {
    super(db);
  }

  async put(actor: Actor, req: SessionBudgetInput): Promise<SessionBudgetView> {
    actor.assertOwner();
    const space = actor.requireSpace();
    const budget = SessionBudget.put(space, req.kind, req.budget, req.requestId, new Date());
    await this.transaction(async (tx) => {
      const once = Idempotency.forActor(tx, actor, req.requestId, SessionBudgetService.ACTION);
      if (await once.previous()) return;
      await new SessionBudgetRepository(tx).add(budget);
      await once.remember({ id: budget.id });
    });
    return this.budgets.budget(actor, req.kind);
  }
}
