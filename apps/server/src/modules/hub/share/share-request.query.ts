import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, NotFound, TeamPeople } from '../../platform';
import {
  type ShareRequestLine,
  ShareRequestListView,
  ShareRequestView,
} from './share-request.view';

// 허락 요청 읽기 (O5b 2026-12-23, docs/팀.md 7장). 세션이 팀에 열려 있어 그 대화의 요청도 팀 사람이 본다
@Injectable()
export class ShareRequestQuery extends BaseQuery {
  private static readonly MAX = 20;

  constructor(
    db: Database,
    private readonly people: TeamPeople,
  ) {
    super(db);
  }

  /** 대화 하나에서 나온 요청 (거둔 것 빼고, 오래된 것부터) */
  async ofChat(actor: Actor, chatId: string): Promise<ShareRequestListView> {
    actor.assertPerson();
    const rows = await this.sql<ShareRequestLine[]>`
      SELECT * FROM (
        SELECT r.*, h.name AS hub_name, h.owner_id AS hub_owner_id
        FROM hub.share_requests r JOIN hub.hubs h ON h.id = r.hub_id
        WHERE r.chat_id = ${chatId} AND r.space_id = ${actor.requireSpace()}
          AND r.status <> 'closed'
        ORDER BY r.id DESC LIMIT ${ShareRequestQuery.MAX}) t ORDER BY id`;
    const names = await this.people.of(actor);
    return new ShareRequestListView(rows.map((r) => new ShareRequestView(r, names, actor.ownerId)));
  }

  async one(actor: Actor, id: string): Promise<ShareRequestView> {
    const [row] = await this.sql<ShareRequestLine[]>`
      SELECT r.*, h.name AS hub_name, h.owner_id AS hub_owner_id
      FROM hub.share_requests r JOIN hub.hubs h ON h.id = r.hub_id
      WHERE r.id = ${id} AND r.space_id = ${actor.requireSpace()}`;
    if (!row) throw new NotFound('없는 요청이에요');
    return new ShareRequestView(row, await this.people.of(actor), actor.ownerId);
  }
}
