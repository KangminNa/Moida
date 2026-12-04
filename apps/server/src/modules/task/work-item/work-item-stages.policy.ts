import { RuleViolation, ValueList } from '../../platform';
import { WORK_ITEM_STAGE, type WorkItemStage } from '../task.tables';

// 일감의 단계 규칙 (docs/운영.md 13.3 · 13.5 P3): plan → design → architect → build → test → review → ship.
// 거칠 단계 목록(stages)이 비었으면 일곱 단계 모두가 계획이다. 앞으로는 한 단계씩만 가고(건너뛰기 없음),
// 뒤로는 어느 단계로든 돌아간다(다시 하기). 배포(ship)로 들어가는 것은 관리자 승인 뒤에만 (원칙 7, 엔티티 · 서비스가 본다)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class WorkItemStages {
  static readonly ALL = WORK_ITEM_STAGE;
  /** 승인 뒤에만 들어가는 단계 */
  static readonly SHIP: WorkItemStage = 'ship';
  /** 시안을 고르면 다음으로 넘어가는 단계 (P4) */
  static readonly DESIGN: WorkItemStage = 'design';

  /** 받은 단계 목록: 겹침을 빼고 정해진 순서로. 모르는 단계면 422, 빈 목록도 422 (정하려면 하나 이상) */
  static listOf(value: readonly string[]): readonly WorkItemStage[] {
    const picked = new Set<WorkItemStage>();
    for (const raw of value) {
      const stage = raw.trim();
      if (!ValueList.has(WORK_ITEM_STAGE, stage))
        throw new RuleViolation(`단계는 ${WORK_ITEM_STAGE.join(' · ')} 중에서예요`);
      picked.add(stage);
    }
    if (picked.size === 0) throw new RuleViolation('단계를 하나 이상 골라요');
    return WORK_ITEM_STAGE.filter((s) => picked.has(s));
  }

  /** 그 일감이 거칠 단계 (목록이 비었으면 모두) */
  static planOf(stages: readonly string[]): readonly WorkItemStage[] {
    const listed = WORK_ITEM_STAGE.filter((s) => stages.includes(s));
    return listed.length > 0 ? listed : WORK_ITEM_STAGE;
  }

  /** 지금 단계 다음 (시작 전이면 첫 단계, 마지막이면 null) */
  static nextOf(
    plan: readonly WorkItemStage[],
    current: WorkItemStage | null,
  ): WorkItemStage | null {
    if (current === null) return plan[0] ?? null;
    return plan[plan.indexOf(current) + 1] ?? null;
  }

  /** 단계 하나 (모르는 값이면 422) */
  static stageOf(value: string): WorkItemStage {
    if (!ValueList.has(WORK_ITEM_STAGE, value))
      throw new RuleViolation(`단계는 ${WORK_ITEM_STAGE.join(' · ')} 중 하나예요`);
    return value;
  }

  /**
   * 에이전트가 넘기는 단계가 맞는가: 계획에 있어야 하고, 앞으로는 다음 단계까지만 (건너뛰기 422).
   * 같은 단계 · 앞 단계(다시 하기)는 된다
   */
  static assertMove(
    plan: readonly WorkItemStage[],
    current: WorkItemStage | null,
    to: WorkItemStage,
  ): void {
    const at = plan.indexOf(to);
    if (at < 0) throw new RuleViolation(`이 일감의 단계가 아니에요: ${to}`);
    const next = WorkItemStages.nextOf(plan, current);
    const limit = next === null ? plan.length - 1 : plan.indexOf(next);
    if (at > limit)
      throw new RuleViolation(`단계를 건너뛸 수 없어요: 다음은 ${next ?? '없음(끝내기)'}이에요`);
  }

  /** 관리자가 정하는 단계: 목록이 있으면 그 안에서 */
  static assertInPlan(stages: readonly string[], stage: WorkItemStage): void {
    if (!WorkItemStages.planOf(stages).includes(stage))
      throw new RuleViolation(`이 일감의 단계 목록에 없는 단계예요: ${stage}`);
  }
}
