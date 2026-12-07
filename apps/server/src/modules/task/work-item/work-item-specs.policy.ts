import { RuleViolation } from '../../platform';
import type { WorkItemStage } from '../task.tables';
import { WorkItemStages } from './work-item-stages.policy';

// 설계서가 먼저인 때 (docs/운영.md D29 · 13.3 P8): 일감의 단계 목록에 설계(architect)가 있으면
// 개발(build)로 넘기거나 개발 이후 단계에서 코드 일을 맡기기 전에 Moda가 설계서를 써 둬야 한다.
// 설계 단계가 없는 작은 일감은 보지 않는다 (작은 수정까지 설계서를 쓰게 하지 않는다)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. WorkItem · WorkItemSpecQuery가 쓴다
export class WorkItemSpecs {
  private static readonly ARCHITECT: WorkItemStage = 'architect';
  private static readonly BUILD: WorkItemStage = 'build';

  /** 단계 넘기기: 설계 → 개발이고 설계서가 없으면 spec_required */
  static assertMove(
    stages: readonly string[],
    from: WorkItemStage | null,
    to: WorkItemStage,
    specRevision: number,
  ): void {
    if (from !== WorkItemSpecs.ARCHITECT || to !== WorkItemSpecs.BUILD) return;
    WorkItemSpecs.assertReady(stages, to, specRevision);
  }

  /** 그 단계에서 코드 일을 맡길 수 있는가: 설계 단계가 있는 일감의 개발 이후면 설계서가 있어야 한다 */
  static assertReady(
    stages: readonly string[],
    stage: WorkItemStage | null,
    specRevision: number,
  ): void {
    if (specRevision > 0 || stage === null) return;
    const plan = WorkItemStages.planOf(stages);
    if (!plan.includes(WorkItemSpecs.ARCHITECT)) return;
    if (plan.indexOf(stage) < plan.indexOf(WorkItemSpecs.BUILD)) return;
    throw new RuleViolation(
      '설계서가 먼저예요: work_item_spec으로 핵심 설계를 쓴 뒤에 개발로 넘겨요',
    ).because('spec_required');
  }
}
