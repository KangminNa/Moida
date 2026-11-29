import { BaseEntity, TableEntity } from '../../platform';
import type { AppTableMarkNew, AppTableMarkRow } from '../community.tables';

// 앱마다 표를 마지막으로 맞춘 보인 순서 (community.app_table_marks, 2026-11-29). 표 줄이 아니라 앱 줄 하나에 둔다:
// 표가 없는 버전이 보여도 순서를 남겨야, 늦게 온 앞 버전의 사건이 표를 되살리지 않는다 (ShownOrder)
export class AppTableMark extends TableEntity<AppTableMarkRow, AppTableMarkNew> {
  static open(spaceId: string, appId: string, order: number, now: Date): AppTableMark {
    return new AppTableMark(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        app_id: appId,
        shown_order: order,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: AppTableMarkRow): AppTableMark {
    return new AppTableMark(row);
  }

  get order(): number {
    return this.row.shown_order;
  }

  /** 이 순서까지 맞췄다 */
  reach(order: number, now: Date): void {
    if (order === this.row.shown_order) return;
    this.put('shown_order', order);
    this.put('updated_at', now);
  }
}
