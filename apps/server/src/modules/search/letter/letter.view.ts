import type { IssueRow } from '../search.tables';

// 구독 메일 회차의 응답 모양 (관리자, docs/검색.md 13d). 받는 사람의 주소는 싣지 않는다 (수만)

/** 회차 한 줄 */
export class IssueView {
  constructor(
    private readonly row: Readonly<
      Pick<
        IssueRow,
        | 'id'
        | 'q'
        | 'cadence'
        | 'format'
        | 'slot'
        | 'status'
        | 'reason'
        | 'card_ids'
        | 'subject'
        | 'version'
        | 'created_at'
        | 'sent_at'
        | 'origin'
      >
    >,
    private readonly counts: { readers: number; sent: number; failed: number } | null = null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      q: r.q,
      cadence: r.cadence,
      format: r.format,
      slot: r.slot,
      status: r.status,
      reason: r.reason,
      cards: r.card_ids.length,
      subject: r.subject,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      sentAt: r.sent_at?.toISOString() ?? null,
      /** search: 그날 흐름의 회차, workshop: 작업장 발행분 (W4c) */
      origin: r.origin,
      counts: this.counts ? { ...this.counts } : null,
    };
  }
}

/** 회차 목록 + 자동 보내기 · 메일 길이 열렸는지 */
export class IssueListView {
  constructor(
    private readonly items: readonly IssueView[],
    private readonly lettersAuto: boolean,
    private readonly mailReady: boolean,
    private readonly subscribers: number,
  ) {}

  toJSON() {
    return {
      items: this.items.map((i) => i.toJSON()),
      lettersAuto: this.lettersAuto,
      mailReady: this.mailReady,
      subscribers: this.subscribers,
    };
  }
}

/** 회차 하나: 미리 보기(제목 · 마크다운 본문) */
export class IssueDetailView {
  constructor(
    private readonly issue: IssueView,
    private readonly markdown: string,
  ) {}

  toJSON() {
    return { ...this.issue.toJSON(), markdown: this.markdown };
  }
}
