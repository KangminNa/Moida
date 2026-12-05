import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  Database,
  MemberDirectory,
  type RoomKeySeat,
  type Sql,
} from '../../platform';
import { AccessToken } from '../grant/access-token.policy';
import { RoomQuery } from '../room/room.query';
import type { RoomKeyRow } from '../workshop.tables';
import { RoomKeyListView, RoomKeyView } from './room-key.view';

// 참여자의 AI 토큰 읽기 (작업장 W3d, docs/작업장.md 14.4)
@Injectable()
export class RoomKeyQuery extends BaseQuery {
  /** 마지막 사용은 이만큼 지났을 때만 다시 적는다 (호출마다 쓰지 않게) */
  private static readonly SEEN_MS = 5 * 60_000;

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly directory: MemberDirectory,
  ) {
    super(db);
  }

  /** 그 작업의 살아 있는 토큰: 관리자는 모두, 회원은 자기 것 (참여하지 않았으면 404) */
  async list(actor: Actor, roomId: string): Promise<RoomKeyListView> {
    const seat = await this.rooms.seat(actor, roomId, false);
    const member = seat.member;
    const rows = await this.sql<RoomKeyRow[]>`
      SELECT * FROM workshop.room_keys
      WHERE room_id = ${seat.room.id} AND revoked_at IS NULL AND expires_at > now()
        ${member === null ? this.sql`` : this.sql`AND member_id = ${member}`}
      ORDER BY created_at DESC LIMIT 200`;
    return new RoomKeyListView(rows.map((r) => new RoomKeyView(r)));
  }

  /**
   * 토큰의 자리 (account ActorGuard가 /mcp에서 platform RoomKeys로 묻는다): 끊지 않았고 만료 전이며 회원이 탈퇴하지 않았을 때.
   * 참여 권한 · 작업 상태는 여기서 보지 않는다: 도구를 부를 때마다 RoomQuery.seat가 본다
   */
  async open(token: string, now: Date): Promise<RoomKeySeat | null> {
    const [row] = await this.sql<RoomKeyRow[]>`
      SELECT * FROM workshop.room_keys
      WHERE token_hash = ${AccessToken.hashOf(token)} AND revoked_at IS NULL AND expires_at > ${now}`;
    if (!row) return null;
    if (!(await this.directory.profiles(this.sql, [row.member_id])).has(row.member_id)) return null;
    if (!row.last_used_at || now.getTime() - row.last_used_at.getTime() > RoomKeyQuery.SEEN_MS)
      await RoomKeyQuery.seen(this.sql, row.id, now);
    return { spaceId: row.space_id, memberId: row.member_id, roomId: row.room_id, keyId: row.id };
  }

  /** 마지막 사용 (version은 올리지 않는다: 쓰는 동안 끊기가 막히지 않게) */
  private static async seen(sql: Sql, id: string, now: Date): Promise<void> {
    await sql`UPDATE workshop.room_keys SET last_used_at = ${now} WHERE id = ${id}`;
  }
}
