import type { GrantRow, JoinLinkRow, RoomRow } from '../workshop.tables';

// 작업의 응답 모양 (docs/작업장.md 12.4 · 12.5). 주인은 참여 · 참여 링크까지, 회원은 작업과 자기 권한만

/** 작업 하나 (목록의 줄) */
export class RoomView {
  constructor(
    private readonly row: Readonly<
      Pick<
        RoomRow,
        | 'id'
        | 'project_id'
        | 'kind'
        | 'site_id'
        | 'name'
        | 'goal'
        | 'state'
        | 'version'
        | 'opened_by'
        | 'created_at'
        | 'updated_at'
      >
    >,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      projectId: r.project_id,
      /** owner 관리자 · agent Moda 에이전트 (C2 room_open) */
      openedBy: r.opened_by,
      kind: r.kind,
      /** 브라우저 작업의 사이트 (C) */
      siteId: r.site_id,
      name: r.name,
      goal: r.goal,
      archived: r.state === 'archived',
      version: r.version,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    };
  }
}

/** 작업 목록 */
export class RoomListView {
  constructor(private readonly rooms: readonly RoomView[]) {}

  toJSON() {
    return { items: this.rooms.map((r) => r.toJSON()) };
  }
}

/** MCP project_rooms의 답 (C2, snake_case) */
export class ToolRoomListView {
  constructor(
    private readonly rows: readonly Pick<
      RoomRow,
      'id' | 'kind' | 'name' | 'goal' | 'site_id' | 'opened_by' | 'created_at'
    >[],
  ) {}

  toJSON() {
    return {
      rooms: this.rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        name: r.name,
        goal: r.goal,
        site_id: r.site_id,
        opened_by: r.opened_by,
        created_at: r.created_at.toISOString(),
      })),
    };
  }
}

/** 참여 한 줄 (주인이 본다). 초대를 받기 전이면 회원 대신 초대한 주소 */
export class GrantLineView {
  constructor(
    private readonly row: Readonly<
      Pick<
        GrantRow,
        | 'id'
        | 'member_id'
        | 'project_id'
        | 'room_id'
        | 'role'
        | 'state'
        | 'via'
        | 'version'
        | 'created_at'
        | 'decided_at'
      >
    >,
    private readonly email: string | null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      memberId: r.member_id,
      email: this.email,
      projectId: r.project_id,
      roomId: r.room_id,
      role: r.role,
      state: r.state,
      via: r.via,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      decidedAt: r.decided_at?.toISOString() ?? null,
    };
  }
}

/** 작업 하나 (주인): 작업 · 이 작업과 그 프로젝트의 참여 · 살아 있는 참여 링크(토큰 없이) · 회원 대화의 예산 (USD) */
export class RoomDetailView {
  private static readonly MICROS = 1_000_000;
  constructor(
    private readonly room: RoomView,
    private readonly grants: readonly GrantLineView[],
    private readonly link: Readonly<Pick<JoinLinkRow, 'id' | 'role' | 'expires_at'>> | null,
    /** 회원 대화(W3c)의 이번 달 예산 · 쓴 돈 (USD micros, 예산 null은 닫힘) · 달 (UTC, 2026-12) */
    private readonly talkBudget: number | null,
    private readonly talkSpent: number,
    private readonly month: string,
    /** 검토 먼저 (W3e-2): 켬 · 하루 수 · 오늘 연 수 (Asia/Seoul, 건너뛴 것 빼고) */
    private readonly review: { on: boolean; daily: number; today: number },
    /** 끝내면 템플릿 새 버전 제안 (W4a) */
    private readonly retro: boolean,
  ) {}

  toJSON() {
    return {
      room: this.room.toJSON(),
      grants: this.grants.map((g) => g.toJSON()),
      joinLink: this.link
        ? { id: this.link.id, role: this.link.role, expiresAt: this.link.expires_at.toISOString() }
        : null,
      talk: {
        budget: this.talkBudget === null ? null : this.talkBudget / RoomDetailView.MICROS,
        spent: this.talkSpent / RoomDetailView.MICROS,
        month: this.month,
      },
      review: this.review,
      retro: this.retro,
    };
  }
}

/** 작업 하나 (회원): 작업 · 내 권한 */
export class MemberRoomView {
  constructor(
    private readonly room: RoomView,
    private readonly role: GrantRow['role'],
  ) {}

  toJSON() {
    return { room: this.room.toJSON(), role: this.role };
  }
}

/** 내가 참여한 작업들 (회원) */
export class MemberRoomListView {
  constructor(private readonly rooms: readonly MemberRoomView[]) {}

  toJSON() {
    return { items: this.rooms.map((r) => r.toJSON()) };
  }
}

/** 초대를 보냈다: 참여 한 줄 · 링크(원문은 이 응답에 한 번) · 메일을 보냈는지 */
export class InviteSentView {
  constructor(
    private readonly grant: GrantLineView,
    private readonly link: string,
    private readonly mailed: boolean,
  ) {}

  toJSON() {
    return { grant: this.grant.toJSON(), link: this.link, mailed: this.mailed };
  }
}

/** 참여 링크를 열었다 (원문은 이 응답에 한 번) */
export class JoinLinkOpenedView {
  constructor(
    private readonly row: Readonly<Pick<JoinLinkRow, 'id' | 'role' | 'expires_at'>>,
    private readonly link: string,
  ) {}

  toJSON() {
    return {
      id: this.row.id,
      role: this.row.role,
      expiresAt: this.row.expires_at.toISOString(),
      link: this.link,
    };
  }
}

/** 회원이 초대를 받거나 참여를 청했다 */
export class JoinResultView {
  constructor(
    private readonly row: Readonly<
      Pick<GrantRow, 'id' | 'state' | 'room_id' | 'project_id' | 'role'>
    >,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      grantId: r.id,
      state: r.state,
      roomId: r.room_id,
      projectId: r.project_id,
      role: r.role,
    };
  }
}

/** 참여 목록 (주인) */
export class GrantListView {
  constructor(private readonly grants: readonly GrantLineView[]) {}

  toJSON() {
    return { items: this.grants.map((g) => g.toJSON()) };
  }
}
