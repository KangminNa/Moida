import { TableRepository } from '../../platform';
import { handoffs } from '../workshop.schema';
import type { HandoffRow, RoomRow } from '../workshop.tables';
import { Handoff } from './handoff';

/** 넘김의 두 끝에서 보는 칸 */
type End = Pick<RoomRow, 'id' | 'project_id' | 'state'>;

// workshop.handoffs ↔ Handoff (H 넘겨주기, docs/작업장.md 18장)
export class HandoffRepository extends TableRepository<HandoffRow, Handoff> {
  protected readonly table = handoffs;
  protected readonly noun = '넘김';

  protected toEntity(row: HandoffRow): Handoff {
    return Handoff.restore(row);
  }

  /**
   * 받는 작업마다 잠그고 (같은 판을 함께 넘기는 두 요청이 handoffs_once에서 500이 되지 않게) 두 끝을 읽는다.
   * 판이 넘기는 작업의 것이 아니거나 받는 작업이 없으면 null (404). fromRoomId가 null이면 판의 작업 (작업을 열며 넘길 때)
   */
  async lockEnds(
    spaceId: string,
    fromRoomId: string | null,
    versionId: string,
    toRoomId: string,
  ): Promise<[End, End] | null> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtext(${`workshop.handoff:${toRoomId}`}))`;
    const [from] = await this.sql<End[]>`
      SELECT r.id, r.project_id, r.state FROM workshop.item_versions v
      JOIN workshop.items i ON i.id = v.item_id
      JOIN workshop.rooms r ON r.id = i.room_id
      WHERE v.id = ${versionId} AND r.space_id = ${spaceId}
        AND (${fromRoomId}::uuid IS NULL OR r.id = ${fromRoomId})`;
    const [to] = await this.sql<End[]>`
      SELECT id, project_id, state FROM workshop.rooms WHERE id = ${toRoomId} AND space_id = ${spaceId}`;
    return from && to ? [from, to] : null;
  }

  /** 같은 판을 같은 작업에 이미 넘겼으면 그 줄 (한 번만, H-D4) */
  same(versionId: string, toRoomId: string): Promise<Handoff | null> {
    return this.findOne({ item_version_id: versionId, to_room_id: toRoomId });
  }
}
