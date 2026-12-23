import type { HubRow, ShareRequestRow } from '../hub.tables';

/** 사람 id → 이름 (platform TeamNames) */
export interface RequestNames {
  nameOf(personId: string | null): string | null;
}

/** 요청과 그 컴퓨터 */
export type ShareRequestLine = ShareRequestRow & {
  hub_name: HubRow['name'];
  hub_owner_id: HubRow['owner_id'];
};

// 허락 요청 하나 (O5b): 대화의 카드와 컴퓨터 화면이 본다
export class ShareRequestView {
  constructor(
    private readonly row: Readonly<ShareRequestLine>,
    private readonly names: RequestNames,
    private readonly me: string | null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      hubId: r.hub_id,
      hubName: r.hub_name,
      ownerName: this.names.nameOf(r.hub_owner_id),
      name: this.names.nameOf(r.person_id),
      /** 내가 보낸(보낼) 요청인가 */
      mine: r.person_id === this.me,
      hand: r.hand,
      target: r.target,
      mode: r.mode,
      term: r.term,
      reason: r.reason,
      status: r.status,
      createdAt: r.created_at.toISOString(),
      answeredAt: r.answered_at?.toISOString() ?? null,
    };
  }
}

export class ShareRequestListView {
  constructor(private readonly requests: readonly ShareRequestView[]) {}

  toJSON() {
    return { requests: this.requests.map((r) => r.toJSON()) };
  }
}
