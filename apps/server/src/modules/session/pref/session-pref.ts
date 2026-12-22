import { BaseEntity } from '../../platform';
import { PLAN_PREF_CHOOSE, type PlanPrefChoose, type PlanPrefNew } from '../session.tables';

// 지난 세션을 고르는 방법 한 줄 (C5a, docs/세션.md 10장): model(빠른 모델이 카드를 보고) · score(점수로만).
// 공간마다 마지막 줄이 지금 값이고 없으면 기본값. 추가만
export class SessionPref extends BaseEntity {
  static readonly CHOOSE: readonly PlanPrefChoose[] = PLAN_PREF_CHOOSE;
  static readonly DEFAULT: PlanPrefChoose = 'model';

  private constructor(private readonly pref: PlanPrefNew) {
    super(pref.id, 1);
  }

  static put(spaceId: string, choose: PlanPrefChoose, requestId: string, now: Date): SessionPref {
    return new SessionPref({
      id: SessionPref.newId(),
      space_id: spaceId,
      choose,
      request_id: requestId,
      created_at: now,
    });
  }

  get row(): PlanPrefNew {
    return this.pref;
  }
}
