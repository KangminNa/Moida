import type { QuotaRow } from '../search.tables';

// 횟수 설정의 응답 모양 (관리자, docs/검색.md 13b). 줄이 없으면 기본값 · version 0

export class QuotaView {
  constructor(
    private readonly row: Readonly<
      Pick<
        QuotaRow,
        | 'free_total'
        | 'weekly'
        | 'space_daily'
        | 'letters_auto'
        | 'subscriptions_max'
        | 'collects_daily'
        | 'requests_open'
      >
    >,
    private readonly version: number,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      freeTotal: r.free_total,
      weekly: r.weekly,
      spaceDaily: r.space_daily,
      lettersAuto: r.letters_auto,
      subscriptionsMax: r.subscriptions_max,
      collectsDaily: r.collects_daily,
      requestsOpen: r.requests_open,
      version: this.version,
    };
  }
}
