import type { TermRow } from '../account.tables';

// 약관 · 개인정보처리방침의 응답 모양 (docs/작업장.md 12.1). 누구나 지금 판을 읽고, 관리자는 새 판을 쓴다

/** 판 하나 */
export class TermView {
  constructor(
    private readonly row: Readonly<Pick<TermRow, 'kind' | 'version' | 'body' | 'created_at'>>,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      kind: r.kind,
      version: r.version,
      body: r.body,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 지금 판 둘 (없으면 null). 둘 다 있어야 가입을 받는다 */
export class TermsNowView {
  constructor(
    private readonly terms: TermView | null,
    private readonly privacy: TermView | null,
  ) {}

  toJSON() {
    return {
      terms: this.terms?.toJSON() ?? null,
      privacy: this.privacy?.toJSON() ?? null,
      open: this.terms !== null && this.privacy !== null,
    };
  }
}
