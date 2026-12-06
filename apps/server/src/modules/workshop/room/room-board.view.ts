import type { ItemKind, ItemRow, ItemVersionRow, RoomKind, RoomRow } from '../workshop.tables';

/** 판의 작업 한 줄: 작업 + 마지막 버전 · 받은 넘김 수 */
export type BoardRoomRow = Pick<RoomRow, 'id' | 'kind' | 'name' | 'state' | 'updated_at'> & {
  last_n: number | null;
  last_kind: ItemKind | null;
  last_at: Date | null;
  handoffs_in: number;
};

/** 레인 사이의 넘김: 종류 쌍마다 수 · 마지막 때 */
export type BoardFlowRow = {
  from_kind: RoomKind;
  to_kind: RoomKind;
  count: number;
  last_at: Date;
};

/** 결과물 한 줄 (G1): 결과물마다 마지막 버전 */
export type BoardOutputRow = Pick<ItemRow, 'title' | 'room_id'> &
  Pick<ItemVersionRow, 'n' | 'mime' | 'link' | 'note' | 'by_kind' | 'created_at'> & {
    item_id: string;
    item_kind: ItemKind;
    version_id: string;
    room_name: string;
    room_kind: RoomKind;
  };

// 프로젝트 판 (콘솔 K1, docs/작업장.md 19장): 종류마다 레인, 레인 사이의 넘김
export class RoomBoardView {
  constructor(
    private readonly lanes: readonly { kind: RoomKind; rooms: readonly BoardRoomRow[] }[],
    private readonly flow: readonly BoardFlowRow[],
    /** 프로젝트의 결과물 한 줄 (G1, 2026-12-06): 작업과 상관없이 최근 버전부터 */
    private readonly outputs: readonly BoardOutputRow[] = [],
  ) {}

  toJSON() {
    return {
      lanes: this.lanes.map((lane) => ({
        kind: lane.kind,
        rooms: lane.rooms.map((r) => ({
          id: r.id,
          kind: r.kind,
          name: r.name,
          state: r.state,
          updatedAt: r.updated_at.toISOString(),
          last:
            r.last_n === null || r.last_kind === null || r.last_at === null
              ? null
              : { n: r.last_n, itemKind: r.last_kind, at: r.last_at.toISOString() },
          handoffsIn: r.handoffs_in,
        })),
      })),
      flow: this.flow.map((f) => ({
        fromKind: f.from_kind,
        toKind: f.to_kind,
        count: f.count,
        lastAt: f.last_at.toISOString(),
      })),
      outputs: this.outputs.map((o) => {
        const link = o.link as { kind?: unknown; url?: unknown; state?: unknown } | null;
        return {
          itemId: o.item_id,
          itemKind: o.item_kind,
          title: o.title,
          roomId: o.room_id,
          roomName: o.room_name,
          roomKind: o.room_kind,
          versionId: o.version_id,
          n: o.n,
          /** 그림으로 보일 파일이 있는가 (사진 · Penpot 썸네일 · 카드뉴스 첫 장): api/room-versions/:id/file */
          image: o.mime?.startsWith('image/') === true,
          link:
            link && typeof link.url === 'string'
              ? {
                  kind: String(link.kind ?? ''),
                  url: link.url,
                  state: typeof link.state === 'string' ? link.state : null,
                }
              : null,
          note: o.note,
          byKind: o.by_kind,
          at: o.created_at.toISOString(),
        };
      }),
    };
  }
}
