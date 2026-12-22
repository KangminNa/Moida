import { type PackFor, PlanPack } from '@moida/transcript';
import { BaseEntity } from '../../platform';
import type { PlanBudgetNew } from '../session.tables';

// 지난 세션 묶음의 글자 예산 한 줄 (C4b, docs/세션.md 10장). 공간 · 일 종류마다 마지막 줄이 지금 값이고 없으면 기본값. 추가만
export class SessionBudget extends BaseEntity {
  /** 예산을 올리라고 알릴 때: 지금 예산으로 묶은 계획이 이만큼은 되고, 그중 이 비율은 모자랐다 */
  static readonly MIN_PLANS = 20;
  static readonly SHORT = 0.3;

  private constructor(private readonly budget: PlanBudgetNew) {
    super(budget.id, 1);
  }

  static put(
    spaceId: string,
    kind: PackFor,
    budget: number,
    requestId: string,
    now: Date,
  ): SessionBudget {
    return new SessionBudget({
      id: SessionBudget.newId(),
      space_id: spaceId,
      kind,
      budget,
      request_id: requestId,
      created_at: now,
    });
  }

  /** 올릴 다음 단계. 표본이 모자라거나 모자란 계획이 적거나 이미 끝 단계면 null */
  static suggest(kind: PackFor, now: number, plans: number, short: number): number | null {
    if (plans < SessionBudget.MIN_PLANS || short / plans < SessionBudget.SHORT) return null;
    return PlanPack.STEPS[kind].find((n) => n > now) ?? null;
  }

  get row(): PlanBudgetNew {
    return this.budget;
  }
}
