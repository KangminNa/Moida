import type { PenpotMemberRow, PenpotSettingRow } from '../workshop.tables';

/** 회원 한 사람의 맞추기 상태 (설정 화면) */
export class PenpotMemberLineView {
  constructor(
    private readonly row: Readonly<PenpotMemberRow>,
    private readonly roomName: string,
    private readonly email: string | null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      roomId: r.room_id,
      roomName: this.roomName,
      memberId: r.member_id,
      email: this.email,
      role: r.role,
      joined: r.joined,
      error: r.error,
      updatedAt: r.updated_at.toISOString(),
    };
  }
}

/** Penpot 설정 (관리자): 토큰 원문은 싣지 않고 넣었는지만 */
export class PenpotSettingsView {
  constructor(
    private readonly url: string | null,
    private readonly row: Readonly<PenpotSettingRow> | null,
    private readonly members: readonly PenpotMemberLineView[],
  ) {}

  toJSON() {
    const r = this.row;
    return {
      url: this.url,
      tokenSet: r?.token_ciphertext != null,
      profileEmail: r?.profile_email ?? null,
      checkedAt: r?.checked_at?.toISOString() ?? null,
      error: r?.error ?? null,
      version: r?.version ?? null,
      /** Moda 에이전트의 Penpot 계정 (W3f-0). 토큰 · MCP 키 원문은 싣지 않는다 */
      moda: {
        connected: r?.moda_profile_id != null,
        profileId: r?.moda_profile_id ?? null,
        mcpReady: r?.moda_mcp_ciphertext != null,
        checkedAt: r?.moda_checked_at?.toISOString() ?? null,
        error: r?.moda_error ?? null,
      },
      members: this.members.map((m) => m.toJSON()),
    };
  }
}
