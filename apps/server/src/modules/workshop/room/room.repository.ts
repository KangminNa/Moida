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
   * Moda 에이전트가 since 뒤에 연 작업 수 (room_open의 하루 한도, C2). 공간마다 잠그고 센다:
   * 함께 들어온 두 요청이 한도를 함께 넘지 않게 (트랜잭션이 끝나면 풀린다)
   */
  async lockAgentOpens(spaceId: string, since: Date): Promise<number> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtext(${`workshop.room_open:${spaceId}`}))`;
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM workshop.rooms
      WHERE space_id = ${spaceId} AND opened_by = 'agent' AND created_at > ${since}`;
    return row?.n ?? 0;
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
