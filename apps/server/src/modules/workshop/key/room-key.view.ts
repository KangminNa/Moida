import type { RoomKeyRow } from '../workshop.tables';

// 참여자의 AI 토큰의 응답 모양 (작업장 W3d, docs/작업장.md 14.4). 해시는 싣지 않는다. 원문은 만든 응답(RoomKeyMadeView)에만

/** 토큰 하나 */
export class RoomKeyView {
  constructor(private readonly row: Readonly<RoomKeyRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      roomId: r.room_id,
      memberId: r.member_id,
      label: r.label,
      expiresAt: r.expires_at.toISOString(),
      lastUsedAt: r.last_used_at?.toISOString() ?? null,
      revokedAt: r.revoked_at?.toISOString() ?? null,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 그 작업의 살아 있는 토큰 (회원: 자기 것, 관리자: 모두) */
export class RoomKeyListView {
  constructor(private readonly items: readonly RoomKeyView[]) {}

  toJSON() {
    return { items: this.items.map((v) => v.toJSON()) };
  }
}

/**
 * 만든 토큰: 원문(token)은 이 응답에 한 번. 다시 보낸 요청(같은 requestId)에는 원문이 없다 (null).
 * mcpUrl은 AI 도구에 넣을 MCP 주소 (사이트 주소를 모르면 null)
 */
export class RoomKeyMadeView {
  constructor(
    private readonly key: RoomKeyView,
    private readonly token: string | null,
    private readonly mcpUrl: string | null,
  ) {}

  toJSON() {
    return { key: this.key.toJSON(), token: this.token, mcpUrl: this.mcpUrl };
  }
}
