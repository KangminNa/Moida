import type { QuotaRow } from '../search.tables';

// 횟수 설정의 응답 모양 (관리자, docs/검색.md 13b). 줄이 없으면 기본값 · version 0

export class QuotaView {
  constructor(
    private readonly row: Readonly<Pick<QuotaRow, 'free_total' | 'weekly' | 'space_daily'>>,
    private readonly version: number,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      freeTotal: r.free_total,
      weekly: r.weekly,
      spaceDaily: r.space_daily,
      version: this.version,
    };
  }
}
