import type { ItemRow, PenpotMemberRow, PenpotSettingRow, RoomRow } from '../workshop.tables';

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

/** Penpot 화면의 파일 한 줄 (결과물 + 함께 읽는 칸, U4c) */
export type DesignFileLine = Pick<ItemRow, 'id' | 'title' | 'penpot_file_id' | 'room_id'> & {
  room_name: RoomRow['name'];
  project_id: RoomRow['project_id'];
  thumb_version_id: string | null;
  ai_file_id: string | null;
  updated_at: Date;
};

/** GET api/design-files (콘솔 U4c): 디자인 작업의 Penpot 파일들. connected면 편집기를 띄울 수 있다 */
export class DesignFileListView {
  constructor(
    private readonly rows: readonly DesignFileLine[],
    private readonly connected: boolean,
  ) {}

  toJSON() {
    return {
      connected: this.connected,
      files: this.rows.map((r) => ({
        itemId: r.id,
        title: r.title,
        roomId: r.room_id,
        roomName: r.room_name,
        projectId: r.project_id,
        /** 마지막 그림 판 (썸네일: api/room-versions/:id/file). 없으면 null */
        thumbVersionId: r.thumb_version_id,
        /** 본 파일이 Penpot에 있는가 (없으면 편집기를 열지 못한다) */
        hasFile: r.penpot_file_id !== null,
        /** 적용하지 않은 AI 사본이 있는가 */
        hasAiCopy: r.ai_file_id !== null,
        updatedAt: r.updated_at.toISOString(),
      })),
    };
  }
}
