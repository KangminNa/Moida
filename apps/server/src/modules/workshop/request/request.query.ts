import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, Forbidden, MemberDirectory } from '../../platform';
import { RoomQuery } from '../room/room.query';
import type { RoomRequestRow } from '../workshop.tables';
import type { RequestListInput } from './request.input';
import { RoomRequestListView, RoomRequestView } from './request.view';

// 요청 읽기 (작업장 W3b, docs/작업장.md 14.2): 관리자는 작업 하나 · 승인 화면의 모든 요청, 회원은 그 작업의 자기 요청만
@Injectable()
export class RequestQuery extends BaseQuery {
  private static readonly LIMIT = 200;

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly directory: MemberDirectory,
  ) {
    super(db);
  }

  /** 작업의 요청: 관리자는 모두(주소와 함께), 회원은 자기 것. 참여하지 않은 작업은 404, 에이전트는 403 */
  async forRoom(actor: Actor, roomId: string): Promise<RoomRequestListView> {
    if (actor.kind === 'agent') throw new Forbidden('owner', '사람만 봐요');
    const seat = await this.rooms.seat(actor, roomId, false);
    const member = seat.member;
    const rows = await this.sql<RoomRequestRow[]>`
      SELECT * FROM workshop.room_requests WHERE room_id = ${seat.room.id}
        ${member === null ? this.sql`` : this.sql`AND member_id = ${member}`}
      ORDER BY created_at DESC LIMIT ${RequestQuery.LIMIT}`;
    return member === null
      ? this.forOwner(rows)
      : new RoomRequestListView(rows.map((r) => new RoomRequestView(r, false)));
  }

  /** 관리자: 공간의 요청 (승인 화면은 state=pending), 작업으로 거를 수 있다 */
  async list(actor: Actor, req: RequestListInput): Promise<RoomRequestListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rows = await this.sql<RoomRequestRow[]>`
      SELECT * FROM workshop.room_requests WHERE space_id = ${spaceId}
        ${req.state === null ? this.sql`` : this.sql`AND state = ${req.state}`}
        ${req.roomId === null ? this.sql`` : this.sql`AND room_id = ${req.roomId}`}
      ORDER BY created_at DESC LIMIT ${RequestQuery.LIMIT}`;
    return this.forOwner(rows);
  }

  private async forOwner(rows: readonly RoomRequestRow[]): Promise<RoomRequestListView> {
    const profiles = await this.directory.profiles(this.sql, [
      ...new Set(rows.map((r) => r.member_id)),
    ]);
    return new RoomRequestListView(
      rows.map((r) => new RoomRequestView(r, true, profiles.get(r.member_id)?.email ?? null)),
    );
  }
}
