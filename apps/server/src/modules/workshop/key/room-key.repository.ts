import { TableRepository } from '../../platform';
import { roomKeys } from '../workshop.schema';
import type { RoomKeyRow } from '../workshop.tables';
import { RoomKey } from './room-key';

// workshop.room_keys ↔ RoomKey (작업장 W3d)
export class RoomKeyRepository extends TableRepository<RoomKeyRow, RoomKey> {
  protected readonly table = roomKeys;
  protected readonly noun = 'AI 연결';

  protected toEntity(row: RoomKeyRow): RoomKey {
    return RoomKey.restore(row);
  }

  /** 같은 회원의 같은 requestId (다시 보낸 만들기) */
  sent(memberId: string, requestId: string): Promise<RoomKey | null> {
    return this.findOne({ member_id: memberId, request_id: requestId });
  }

  /** 회원이 그 작업에 쥔 살아 있는 토큰 수. 회원 × 작업마다 잠근다 (동시에 만들어도 한도를 넘지 않게) */
  async liveOf(roomId: string, memberId: string, now: Date): Promise<number> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`workshop.room_keys:${roomId}:${memberId}`}, 0))`;
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM workshop.room_keys
      WHERE room_id = ${roomId} AND member_id = ${memberId}
        AND revoked_at IS NULL AND expires_at > ${now}`;
    return Number(row?.n ?? 0);
  }
}
