import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { ReaderNew, ReaderRow } from '../search.tables';
import { ReaderView } from './reader.view';

// 가입한 사람 (search.readers, docs/검색.md 13b): 메일 주소 하나와 동의한 약관 판. 비밀번호는 없다 (메일 코드가 로그인).
// 탈퇴하면 주소를 지우고 left_at만 남긴다 (개인정보, 원칙 2의 예외와 같은 길). 쓴 횟수(uses)는 줄 id를 가리켜 그대로 남는다
export class Reader extends TableEntity<ReaderRow, ReaderNew> {
  /**
   * 처음 가입: 지금 약관 · 개인정보처리방침의 판(current, 없으면 null)에 동의해야 한다.
   * 판이 없으면 terms_closed, 동의가 없거나 지금 판이 아니면 consent_required (둘 다 422)
   */
  static join(
    spaceId: string,
    email: string,
    agree: { terms: number; privacy: number } | null,
    current: { terms: number | null; privacy: number | null },
    now: Date,
  ): Reader {
    if (current.terms === null || current.privacy === null)
      throw new RuleViolation('아직 가입을 받지 않아요').because('terms_closed');
    if (!agree || agree.terms !== current.terms || agree.privacy !== current.privacy)
      throw new RuleViolation('약관 · 개인정보처리방침에 동의해야 가입돼요').because(
        'consent_required',
      );
    return new Reader(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        email,
        email_key: email.trim().toLowerCase(),
        terms_version: current.terms,
        privacy_version: current.privacy,
        left_at: null,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: ReaderRow): Reader {
    return new Reader(row);
  }

  /** 탈퇴: 주소를 지운다. 다시 가입하면 새 줄이다 */
  leave(now: Date): void {
    if (this.row.left_at !== null) throw new RuleViolation('이미 탈퇴했어요');
    this.put('email', null);
    this.put('email_key', null);
    this.put('left_at', now);
  }

  view(): ReaderView {
    return new ReaderView(this.row);
  }
}
