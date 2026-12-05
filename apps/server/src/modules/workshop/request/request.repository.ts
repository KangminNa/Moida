import { TableRepository } from '../../platform';
import { roomRequests } from '../workshop.schema';
import type { RoomRequestRow, RoomRow } from '../workshop.tables';
import { RoomRequest } from './room-request';

// workshop.room_requests ↔ RoomRequest (작업장 W3b)
export class RequestRepository extends TableRepository<RoomRequestRow, RoomRequest> {
  protected readonly table = roomRequests;
  protected readonly noun = '요청';

  protected toEntity(row: RoomRequestRow): RoomRequest {
    return RoomRequest.restore(row);
  }

  /** 같은 회원의 같은 requestId (다시 보낸 요청) */
  sent(memberId: string, requestId: string): Promise<RoomRequest | null> {
    return this.findOne({ member_id: memberId, request_id: requestId });
  }

  /** 회원이 기다리게 둔 요청 수. 회원마다 잠근다 (동시에 보내도 한도를 넘지 않게) */
  async pendingOf(spaceId: string, memberId: string): Promise<number> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`workshop.room_requests:${memberId}`}, 0))`;
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM workshop.room_requests
      WHERE space_id = ${spaceId} AND member_id = ${memberId} AND state = 'pending'`;
    return Number(row?.n ?? 0);
  }

  /** 요청의 작업 (이름 · 상태): 승인할 때 대화 제목 · 보관 확인에 */
  async roomOf(roomId: string): Promise<Pick<RoomRow, 'name' | 'state'> | null> {
    const [row] = await this.sql<Pick<RoomRow, 'name' | 'state'>[]>`
      SELECT name, state FROM workshop.rooms WHERE id = ${roomId}`;
    return row ?? null;
  }

  /** 대상 판의 이름 (대화에 싣는다): "<결과물 제목> <n>번째 버전 (결과물 <id>)". 그 작업의 판이 아니면 null */
  async targetOf(roomId: string, versionId: string): Promise<string | null> {
    const [row] = await this.sql<{ title: string; n: number; item_id: string }[]>`
      SELECT i.title, v.n, i.id AS item_id FROM workshop.item_versions v
      JOIN workshop.items i ON i.id = v.item_id
      WHERE v.id = ${versionId} AND i.room_id = ${roomId}`;
    return row ? `${row.title} ${row.n}번째 버전 (결과물 ${row.item_id})` : null;
  }
}
