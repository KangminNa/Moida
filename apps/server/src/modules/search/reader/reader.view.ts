import type { ReaderRow } from '../search.tables';

// 가입한 사람의 응답 모양 (docs/검색.md 13b). 본인은 자기 주소 · 남은 횟수, 관리자는 수 · 최근 가입 · 쓴 횟수

/** 가입한 사람 (본인) */
export class ReaderView {
  constructor(private readonly row: Readonly<Pick<ReaderRow, 'email' | 'created_at'>>) {}

  toJSON() {
    return { email: this.row.email ?? '', joinedAt: this.row.created_at.toISOString() };
  }
}

/** 관리자의 가입 보기: 수 · 최근 50명(주소 · 가입한 때 · 쓴 횟수) */
export class ReadersAdminView {
  constructor(
    private readonly total: number,
    private readonly left: number,
    private readonly recent: readonly (Pick<ReaderRow, 'id' | 'email' | 'created_at'> & {
      uses: number;
    })[],
  ) {}

  toJSON() {
    return {
      total: this.total,
      left: this.left,
      recent: this.recent.map((r) => ({
        id: r.id,
        email: r.email ?? '',
        joinedAt: r.created_at.toISOString(),
        uses: r.uses,
      })),
    };
  }
}
