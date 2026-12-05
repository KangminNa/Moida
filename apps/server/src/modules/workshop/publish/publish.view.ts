import type { PublishRow } from '../workshop.tables';

// 발행 계획의 응답 모양 (작업장 W4c, docs/작업장.md 15.3). 보낼 곳(구독 흐름의 이름)은 구독한 사람의 검색어라 관리자에게만 싣는다.
// 받은 쪽의 지금(progress: 상태 · 받는 사람 · 보냄 · 실패 수)은 승인한 계획에만, 사람 정보 없이 수만

/** 계획 하나 */
export class PublishView {
  constructor(
    private readonly row: Readonly<PublishRow>,
    private readonly progress: {
      readonly status: string;
      readonly readers: number;
      readonly sent: number;
      readonly failed: number;
    } | null,
    private readonly owner: boolean,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      roomId: r.room_id,
      itemId: r.item_id,
      itemVersionId: r.item_version_id,
      target: r.target,
      subject: r.subject,
      intro: r.intro,
      state: r.state,
      byKind: r.by_kind,
      engine: r.engine,
      note: r.note,
      readers: r.readers,
      progress: this.progress ? { ...this.progress } : null,
      decidedAt: r.decided_at?.toISOString() ?? null,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      ...(this.owner ? { place: r.place, placeLabel: r.place_label } : {}),
    };
  }
}

/** 계획 목록 */
export class PublishListView {
  constructor(private readonly items: readonly PublishView[]) {}

  toJSON() {
    return { items: this.items.map((v) => v.toJSON()) };
  }
}

/** 보낼 수 있는 곳 (관리자): 구독 흐름마다 이름 · 받는 사람 수, 메일을 보낼 수 있는지 */
export class PublishPlacesView {
  constructor(
    private readonly places: readonly { ref: string; label: string; readers: number }[],
    private readonly mailReady: boolean,
  ) {}

  toJSON() {
    return {
      places: this.places.map((p) => ({ ref: p.ref, label: p.label, readers: p.readers })),
      mailReady: this.mailReady,
    };
  }
}
