import { TableRepository } from '../../platform';
import { rooms } from '../workshop.schema';
import type { RoomRow } from '../workshop.tables';
import { Room } from './room';

// workshop.rooms ↔ Room
export class RoomRepository extends TableRepository<RoomRow, Room> {
  protected readonly table = rooms;
  protected readonly noun = '작업';

  protected toEntity(row: RoomRow): Room {
    return Room.restore(row);
  }

  /**
   * Penpot 팀 · 프로젝트를 잇는다 (W2c). 이미 이어져 있으면 그대로 두고 이어진 것을 돌려준다.
   * 작업의 고치기가 아니라 version을 올리지 않는다 (콘솔에서 고치던 작업이 409가 되지 않게)
   */
  async linkPenpot(id: string, made: readonly [string, string]): Promise<[string, string]> {
    await this.updateRows(
      rooms,
      { penpot_team_id: made[0], penpot_project_id: made[1] },
      { id, penpot_team_id: null },
    );
    const [row] = await this.rows(rooms, { id });
    if (!row?.penpot_team_id || !row.penpot_project_id)
      throw new Error('Penpot 팀을 잇지 못했어요');
    return [row.penpot_team_id, row.penpot_project_id];
  }
}
