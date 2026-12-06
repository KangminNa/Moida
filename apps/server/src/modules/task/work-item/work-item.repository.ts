import { TableRepository } from '../../platform';
import { workItems } from '../task.schema';
import type { WorkItemRow } from '../task.tables';
import { WorkItem } from './work-item';

// task.work_items ↔ WorkItem. 불러오기 · 잠그기 · 저장(바뀐 칸만, version으로 늦은 쓰기를 막는다)은 기반이 한다.
export class WorkItemRepository extends TableRepository<WorkItemRow, WorkItem> {
  protected readonly table = workItems;
  protected readonly noun = '일감';

  protected toEntity(row: WorkItemRow): WorkItem {
    return WorkItem.restore(row);
  }

  /** 그 작업(workshop의 코드 작업, C)의 일감이 이미 있는가 */
  async hasRoom(spaceId: string, roomId: string): Promise<boolean> {
    return (await this.findOne({ space_id: spaceId, room_id: roomId })) !== null;
  }
}
