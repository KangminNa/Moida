import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { WorkItemSpecBy, WorkItemSpecNew, WorkItemSpecRow } from '../task.tables';
import { WorkItemSpecSettingsView, WorkItemSpecView } from './work-item.view';

// 일감의 설계서 한 판 (task.work_item_specs, 추가만, docs/운영.md D29 · 13.3 P8): 핵심 설계는 Moda 에이전트가 직접 쓴다.
// 범위 · 인터페이스 · 데이터 · 화면 · 나눌 경로 · 하지 않을 것을 글 하나에. 고치면 새 판이다 (원칙 2).
// 관리자가 쓴 판이 마지막이면 Moda의 새 판은 판이 아니라 설정 바꾸기 제안으로 올라간다 (원칙 3, WorkItemSpecService)
export class WorkItemSpec extends TableEntity<WorkItemSpecRow, WorkItemSpecNew> {
  static readonly BODY_MAX = 8000;

  /** 새 판: 앞 판(없으면 0) 다음 번호 */
  static write(
    spaceId: string,
    workItemId: string,
    previous: number,
    body: string,
    by: { kind: WorkItemSpecBy; taskId: string | null },
    now: Date,
  ): WorkItemSpec {
    const text = body.trim();
    if (text.length < 1 || text.length > WorkItemSpec.BODY_MAX)
      throw new RuleViolation(`설계서는 1~${WorkItemSpec.BODY_MAX}자예요`);
    return new WorkItemSpec(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        work_item_id: workItemId,
        revision: previous + 1,
        body: text,
        by: by.kind,
        task_id: by.taskId,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: WorkItemSpecRow): WorkItemSpec {
    return new WorkItemSpec(row);
  }

  /** 판 번호 (다음 판 · 본 판 비교) */
  get revision(): number {
    return this.row.revision;
  }

  /** 관리자가 쓴 판인가: 마지막 판이 관리자의 것이면 Moda는 제안으로만 고친다 (원칙 3) */
  get byOwner(): boolean {
    return this.row.by === 'owner';
  }

  /** 설정 바꾸기 제안의 지금 값 */
  settingLine(): ReturnType<typeof WorkItemSpecSettingsView.line> {
    return WorkItemSpecSettingsView.line(this.row.work_item_id, this.row);
  }

  view(): WorkItemSpecView {
    return new WorkItemSpecView(this.row);
  }
}
