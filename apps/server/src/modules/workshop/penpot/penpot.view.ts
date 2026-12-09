import type { ItemRow, PenpotSettingRow, RoomRow } from '../workshop.tables';

/** Penpot 설정 (관리자): 토큰 원문은 싣지 않고 넣었는지만 */
export class PenpotSettingsView {
  constructor(
    private readonly url: string | null,
    private readonly row: Readonly<PenpotSettingRow> | null,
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

/** Penpot 사람 칸 (관리자, 2026-12-09): 팀 멤버와 받지 않은 초대. Moda 에이전트 · 팀 주인은 바꾸지 못한다 */
export class PenpotPeopleView {
  constructor(
    private readonly people: readonly {
      profileId: string | null;
      email: string;
      name: string;
      role: string;
      expired: boolean;
    }[],
    private readonly modaEmail: string,
  ) {}

  toJSON() {
    const fixed = (p: { email: string; role: string }) => ({
      moda: p.email === this.modaEmail,
      owner: p.role === 'owner',
    });
    return {
      members: this.people
        .filter((p) => p.profileId !== null)
        .map((p) => ({ email: p.email, name: p.name, role: p.role, ...fixed(p) })),
      invites: this.people
        .filter((p) => p.profileId === null)
        .map((p) => ({ email: p.email, role: p.role, expired: p.expired, ...fixed(p) })),
    };
  }
}

/** 초대 하나 (POST api/rooms/:id/penpot/invites): 받기 링크를 그 사람에게 직접 보낸다 (Penpot의 메일이 없어도) */
export class PenpotInviteView {
  constructor(
    private readonly email: string,
    private readonly role: string,
    private readonly link: string,
  ) {}

  toJSON() {
    return { email: this.email, role: this.role, link: this.link };
  }
}
