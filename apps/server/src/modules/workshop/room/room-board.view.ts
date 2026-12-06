import type { ItemKind, RoomKind, RoomRow } from '../workshop.tables';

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

// 프로젝트 판 (콘솔 K1, docs/작업장.md 19장): 종류마다 레인, 레인 사이의 넘김
export class RoomBoardView {
  constructor(
    private readonly lanes: readonly { kind: RoomKind; rooms: readonly BoardRoomRow[] }[],
    private readonly flow: readonly BoardFlowRow[],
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
    };
  }
}
