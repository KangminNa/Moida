import type { RoomRequestRow } from '../workshop.tables';

// 요청의 응답 모양 (작업장 W3b, docs/작업장.md 14.2). 회원은 자기 요청만 보고, 관리자는 요청한 회원의 주소 · 열린 대화를 함께 본다

/** 요청 하나. 관리자의 화면이면 요청한 회원의 주소(탈퇴했으면 null)와 열린 대화를 함께 싣는다 */
export class RoomRequestView {
  constructor(
    private readonly row: Readonly<RoomRequestRow>,
    private readonly owner: boolean,
    private readonly email: string | null = null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      roomId: r.room_id,
      itemVersionId: r.item_version_id,
      body: r.body,
      state: r.state,
      note: r.note,
      decidedAt: r.decided_at?.toISOString() ?? null,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      ...(this.owner ? { memberEmail: this.email, chatId: r.chat_id } : {}),
    };
  }
}

/** 요청 목록 (관리자: 작업 하나 · 승인 화면의 기다리는 것 모두, 회원: 그 작업의 자기 요청) */
export class RoomRequestListView {
  constructor(private readonly items: readonly RoomRequestView[]) {}

  toJSON() {
    return { items: this.items.map((v) => v.toJSON()) };
  }
}
