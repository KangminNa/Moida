import { BaseEntity, RuleViolation, TableEntity, ValueList } from '../../platform';
import { TERM_KIND, type TermNew, type TermRow } from '../account.tables';
import { TermView } from './terms.view';

// 약관 · 개인정보처리방침의 판 하나 (account.terms, 추가만, docs/작업장.md 12.1). 판은 종류마다 1부터 하나씩 오른다.
// 둘 다 판이 있어야 가입을 받는다 (TermsVersions)
export class Term extends TableEntity<TermRow, TermNew> {
  static readonly BODY_MAX = 50_000;

  /** 새 판: 앞 판(없으면 0) 다음 번호 */
  static next(spaceId: string, kind: string, body: string, lastVersion: number, now: Date): Term {
    if (!ValueList.has(TERM_KIND, kind))
      throw new RuleViolation(`kind는 ${TERM_KIND.join(' · ')} 중 하나예요`);
    const text = body.trim();
    if (text.length === 0 || text.length > Term.BODY_MAX)
      throw new RuleViolation(`본문은 1~${Term.BODY_MAX}자예요`);
    return new Term(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        kind,
        version: lastVersion + 1,
        body: text,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: TermRow): Term {
    return new Term(row);
  }

  view(): TermView {
    return new TermView(this.row);
  }
}
