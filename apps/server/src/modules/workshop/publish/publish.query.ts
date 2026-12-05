import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  Database,
  Forbidden,
  LetterMail,
  Publishers,
  type PublishProgress,
} from '../../platform';
import { RoomQuery } from '../room/room.query';
import { publishes } from '../workshop.schema';
import type { PublishRow } from '../workshop.tables';
import { Publish } from './publish';
import type { PublishListInput } from './publish.input';
import { PublishListView, PublishPlacesView, PublishView } from './publish.view';

// 발행 계획 읽기 (작업장 W4c, docs/작업장.md 15.3): 작업의 계획(관리자 · 참여한 회원), 승인 화면의 계획 · 보낼 곳(관리자).
// 승인한 계획은 대상(platform Publishers)에게 지금 보낸 수를 묻는다. 보낼 곳의 이름은 관리자에게만
@Injectable()
export class PublishQuery extends BaseQuery {
  private static readonly LIMIT = 200;

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly publishers: Publishers,
    private readonly mail: LetterMail,
  ) {
    super(db);
  }

  /** 작업의 계획: 관리자 · 참여한 회원(보기 이상). 에이전트는 403 */
  async forRoom(actor: Actor, roomId: string): Promise<PublishListView> {
    if (actor.kind === 'agent') throw new Forbidden('owner', '사람만 봐요');
    const seat = await this.rooms.seat(actor, roomId, false);
    const rows = await this.rows(
      publishes,
      { room_id: seat.room.id },
      { order: ['created_at desc'], limit: PublishQuery.LIMIT },
    );
    return this.listOf(seat.room.space_id, rows, seat.by[0] === 'owner');
  }

  /** 관리자: 공간의 계획 (승인 화면은 state=pending) */
  async list(actor: Actor, req: PublishListInput): Promise<PublishListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rows = await this.sql<PublishRow[]>`
      SELECT * FROM workshop.publishes WHERE space_id = ${spaceId}
        ${req.state === null ? this.sql`` : this.sql`AND state = ${req.state}`}
      ORDER BY created_at DESC LIMIT ${PublishQuery.LIMIT}`;
    return this.listOf(spaceId, rows, true);
  }

  /** 관리자: 보낼 수 있는 곳 (구독 흐름 · 받는 사람 수) */
  async places(actor: Actor): Promise<PublishPlacesView> {
    actor.assertOwner();
    const places = await this.publishers.places(this.sql, Publish.TARGET, actor.requireSpace());
    return new PublishPlacesView(places, this.mail.ready());
  }

  private async listOf(
    spaceId: string,
    rows: readonly PublishRow[],
    owner: boolean,
  ): Promise<PublishListView> {
    const refs = rows.flatMap((r) => (r.sent_ref === null ? [] : [r.sent_ref]));
    const progress: ReadonlyMap<string, PublishProgress> = await this.publishers.progress(
      this.sql,
      Publish.TARGET,
      spaceId,
      refs,
    );
    return new PublishListView(
      rows.map(
        (r) =>
          new PublishView(
            r,
            r.sent_ref === null ? null : (progress.get(r.sent_ref) ?? null),
            owner,
          ),
      ),
    );
  }
}
