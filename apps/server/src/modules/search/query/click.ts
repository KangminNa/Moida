import { BaseEntity, TableEntity } from '../../platform';
import type { ClickNew, ClickRow } from '../search.tables';

// 출처 누름 한 줄 (search.clicks, 추가만, docs/검색.md 13c). (검색, 카드)마다 한 번이고 누른 사람은 남기지 않는다.
// 시범의 신호(출처를 누른 검색의 몫)가 된다
export class Click extends TableEntity<ClickRow, ClickNew> {
  static open(fields: { spaceId: string; queryId: string; cardId: string }, now: Date): Click {
    return new Click(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        query_id: fields.queryId,
        card_id: fields.cardId,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: ClickRow): Click {
    return new Click(row);
  }
}
