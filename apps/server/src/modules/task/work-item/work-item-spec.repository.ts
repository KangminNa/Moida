import { TableRepository } from '../../platform';
import { workItemSpecs } from '../task.schema';
import type { WorkItemSpecRow } from '../task.tables';
import { WorkItemSpec } from './work-item-spec';

// task.work_item_specs ↔ WorkItemSpec (추가만). 판 번호는 일감을 잠근 뒤 마지막 판에서 정한다 (WorkItemSpecService)
export class WorkItemSpecRepository extends TableRepository<WorkItemSpecRow, WorkItemSpec> {
  protected readonly table = workItemSpecs;
  protected readonly noun = '설계서';

  protected toEntity(row: WorkItemSpecRow): WorkItemSpec {
    return WorkItemSpec.restore(row);
  }

  /** 그 일감의 마지막 판 (없으면 null) */
  latest(workItemId: string): Promise<WorkItemSpec | null> {
    return this.findOne({ work_item_id: workItemId }, { order: ['revision desc'] });
  }
}
