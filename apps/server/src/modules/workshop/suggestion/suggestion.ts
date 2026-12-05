import { Conflict, DomainEvent, Forbidden, RuleViolation, TableEntity } from '../../platform';
import { Item } from '../item/item';
import { SuggestionView } from '../item/item.view';
import type { SuggestionNew, SuggestionRow } from '../workshop.tables';

// AI 제안 하나 (workshop.suggestions, docs/작업장.md 14.5, W3e-1). 만들기는 결과물(Item.suggest)이 하고 여기서는 닫기만 한다.
// 받기 · 버리기는 편집기가 같이 쓰는 초안에 하고, 닫을 때 받은 · 버린 문단 수를 적는다. 글은 고치지 않는다 (트리거가 지킨다)
export class Suggestion extends TableEntity<SuggestionRow, SuggestionNew> {
  /** 받은 · 버린 문단 수의 한도 (글 하나의 문단 수보다 넉넉하게) */
  private static readonly COUNT_MAX = 10_000;

  static restore(row: SuggestionRow): Suggestion {
    return new Suggestion(row);
  }

  get roomId(): string {
    return this.row.room_id;
  }

  /** 닫기: 사람(관리자 · 회원)만. 이미 닫혔으면 409 */
  close(by: [string, string | null], accepted: number, dropped: number, now: Date): void {
    if (by[0] !== 'owner' && by[0] !== 'member')
      throw new Forbidden('room_role', '제안은 사람이 닫아요');
    if (this.row.state === 'closed') throw new Conflict('이미 닫은 제안이에요');
    if (accepted > Suggestion.COUNT_MAX || dropped > Suggestion.COUNT_MAX)
      throw new RuleViolation('문단 수가 너무 커요').because('suggestion_count');
    this.put('state', 'closed');
    this.put('accepted', accepted);
    this.put('dropped', dropped);
    this.put('closed_at', now);
    this.put('closed_by_kind', by[0] as 'owner' | 'member');
    this.put('closed_by_id', by[1]);
    this.record(
      new DomainEvent(Item.SUGGESTION_CHANGED, 1, this.row.space_id, {
        roomId: this.row.room_id,
        itemId: this.row.item_id,
        suggestionId: this.id,
      }),
    );
  }

  view(): SuggestionView {
    return new SuggestionView(this.row);
  }
}
