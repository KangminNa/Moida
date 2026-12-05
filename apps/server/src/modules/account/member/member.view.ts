import type { MemberRow } from '../account.tables';

// 회원의 응답 모양 (docs/작업장.md 12.1). 본인은 자기 주소 · 가입한 때, 관리자는 수 · 최근 가입

/** 회원 (본인) */
export class MemberView {
  constructor(private readonly row: Readonly<Pick<MemberRow, 'email' | 'created_at'>>) {}

  toJSON() {
    return { email: this.row.email ?? '', joinedAt: this.row.created_at.toISOString() };
  }
}

/** 관리자의 가입 보기: 수 · 최근 50명(주소 · 가입한 때) */
export class MembersAdminView {
  constructor(
    private readonly total: number,
    private readonly left: number,
    private readonly recent: readonly Pick<MemberRow, 'id' | 'email' | 'created_at'>[],
  ) {}

  toJSON() {
    return {
      total: this.total,
      left: this.left,
      recent: this.recent.map((r) => ({
        id: r.id,
        email: r.email ?? '',
        joinedAt: r.created_at.toISOString(),
      })),
    };
  }
}
