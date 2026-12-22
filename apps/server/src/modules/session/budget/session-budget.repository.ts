import { BaseRepository, type Row } from '../../platform';
import { planBudgets } from '../session.schema';
import type { SessionBudget } from './session-budget';

// session.plan_budgets (C4b). 추가만 한다 (트리거가 고치기 · 지우기를 막는다)
export class SessionBudgetRepository extends BaseRepository<SessionBudget> {
  protected toEntity(_row: Row): SessionBudget {
    throw new Error('묶음 예산은 다시 불러오지 않아요');
  }

  async add(budget: SessionBudget): Promise<void> {
    await this.insertRows(planBudgets, budget.row);
  }
}
