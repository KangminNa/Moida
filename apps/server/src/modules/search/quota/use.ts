import { BaseEntity, TableEntity } from '../../platform';
import type { UseNew, UseRow } from '../search.tables';

// 쓴 횟수 한 줄 (search.uses, 추가만, docs/검색.md 13b): 글을 받은 검색 한 번. 같은 사람 · 같은 질문 열쇠 · 같은 주는 한 줄 (unique)
export class Use extends TableEntity<UseRow, UseNew> {
  static record(
    fields: {
      spaceId: string;
      readerId: string;
      key: string;
      articleId: string;
      paidBy: UseRow['paid_by'];
      weekStart: string;
    },
    now: Date,
  ): Use {
    return new Use(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        reader_id: fields.readerId,
        key: fields.key,
        article_id: fields.articleId,
        paid_by: fields.paidBy,
        week_start: fields.weekStart,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: UseRow): Use {
    return new Use(row);
  }
}
