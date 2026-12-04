import { BaseEntity, RuleViolation, TableEntity, ValueList } from '../../platform';
import {
  GOLDEN_STATUS,
  type GoldenCreatedBy,
  type GoldenNew,
  type GoldenRow,
} from '../search.tables';
import { GoldenView } from './golden.view';

// 골든 질문 (search.goldens, docs/검색.md 6.2 · 13c): 질문 + 꼭 나와야 할 카드 + 나오면 안 될 카드.
// AI가 후보(candidate)를 올리고 관리자가 고른다(active) · 내린다(retired). 관리자가 쓴 것은 바로 active.
// 꼭 나와야 할 카드가 모두 만료되거나 바뀌면 "쉼"(GoldenQuery가 읽을 때 계산): 견주기에 쓰지 않는다
export class Golden extends TableEntity<GoldenRow, GoldenNew> {
  static readonly CARDS_MAX = 10;
  /** 고른 골든 질문의 상한 */
  static readonly ACTIVE_MAX = 50;
  /** 제안 일 하나가 올리는 후보의 상한 */
  static readonly PER_RUN = 5;

  static open(
    fields: {
      spaceId: string;
      q: string;
      must: readonly string[];
      mustNot: readonly string[];
      createdBy: GoldenCreatedBy;
      taskId: string | null;
    },
    now: Date,
  ): Golden {
    const must = [...new Set(fields.must)];
    const mustNot = [...new Set(fields.mustNot)];
    if (must.length === 0) throw new RuleViolation('꼭 나와야 할 카드를 하나 이상 넣어 주세요');
    if (must.length > Golden.CARDS_MAX || mustNot.length > Golden.CARDS_MAX)
      throw new RuleViolation(`카드는 ${Golden.CARDS_MAX}장까지예요`);
    if (must.some((id) => mustNot.includes(id)))
      throw new RuleViolation('같은 카드가 꼭 나올 카드와 나오면 안 될 카드에 함께 있어요');
    return new Golden(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        q: fields.q,
        must,
        must_not: mustNot,
        status: fields.createdBy === 'owner' ? 'active' : 'candidate',
        created_by: fields.createdBy,
        task_id: fields.taskId,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: GoldenRow): Golden {
    return new Golden(row);
  }

  get activating(): boolean {
    return this.row.status === 'active';
  }

  /** 고르기 · 내리기 · 후보로 돌리기 (관리자) */
  setStatus(status: string): void {
    if (!ValueList.has(GOLDEN_STATUS, status))
      throw new RuleViolation(`status는 ${GOLDEN_STATUS.join(' · ')} 중 하나예요`);
    this.put('status', status);
  }

  view(): GoldenView {
    return new GoldenView(this.row, false);
  }
}
