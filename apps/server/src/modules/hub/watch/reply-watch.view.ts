import type { HubRow, ReplyWatchRow } from '../hub.tables';

export type ReplyWatchLine = ReplyWatchRow & {
  hub_name: HubRow['name'];
  hub_owner_id: HubRow['owner_id'];
};

// 세션의 "지켜보는 중" 한 줄 (V5b)
export class ReplyWatchView {
  constructor(
    private readonly row: Readonly<ReplyWatchLine>,
    private readonly me: string | null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      hubId: r.hub_id,
      hubName: r.hub_name,
      /** 내 컴퓨터인가 (멈추기는 그 주인만) */
      mine: r.hub_owner_id === this.me,
      app: r.app,
      partner: r.partner,
      state: r.state,
      reason: r.reason,
      replies: r.replies,
      max: r.replies_max,
      until: r.until.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    };
  }
}

export class ReplyWatchListView {
  constructor(private readonly watches: readonly ReplyWatchView[]) {}

  toJSON() {
    return { watches: this.watches.map((w) => w.toJSON()) };
  }
}
