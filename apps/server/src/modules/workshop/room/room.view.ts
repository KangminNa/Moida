import type { RoomRow } from '../workshop.tables';

// 작업의 응답 모양 (docs/작업장.md 12.4 · 12.5)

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

/** 작업 하나 (관리자): 작업 · 검토 먼저 · 회고 */
export class RoomDetailView {
  constructor(
    private readonly room: RoomView,
    /** 검토 먼저 (W3e-2): 켬 · 하루 수 · 오늘 연 수 (Asia/Seoul, 건너뛴 것 빼고) */
    private readonly review: { on: boolean; daily: number; today: number },
    /** 끝내면 템플릿 새 버전 제안 (W4a) */
    private readonly retro: boolean,
  ) {}

  toJSON() {
    return { room: this.room.toJSON(), review: this.review, retro: this.retro };
  }
}
