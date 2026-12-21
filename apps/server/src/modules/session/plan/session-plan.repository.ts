import { BaseRepository, type Row } from '../../platform';
import { plans, uses } from '../session.schema';
import type { UseNew } from '../session.tables';
import { SessionPlan } from './session-plan';

// session.plans · session.uses (C2). 추가만 한다 (트리거가 고치기 · 지우기를 막는다)
export class SessionPlanRepository extends BaseRepository<SessionPlan> {
  protected toEntity(_row: Row): SessionPlan {
    throw new Error('계획 기록은 다시 불러오지 않아요');
  }

  async add(plan: SessionPlan): Promise<void> {
    await this.insertRows(plans, plan.row);
    const rows = plan.promptUses;
    if (rows.length > 0) await this.insertRows(uses, rows);
  }

  async addUse(row: UseNew): Promise<void> {
    await this.insertRows(uses, row);
  }
}
