import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database } from '../../platform';
import { HubLinks } from '../link/hub-links';
import { type DirectHubRow, HubDirectView } from './hub-direct.view';

// 직접 연 세션 읽기 (docs/허브.md 5p-4). 세션은 팀원 모두가 보므로(docs/팀.md) 허락받지 않은 컴퓨터의 것도 보인다.
// 컴퓨터에 대해 더 보이는 것은 이름과 주인뿐이고, 그것은 허브 목록도 팀원에게 보이는 것이다
@Injectable()
export class HubDirectQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly links: HubLinks,
  ) {
    super(db);
  }

  async list(actor: Actor): Promise<HubDirectView> {
    actor.assertPerson();
    const ids = this.links.directHubs();
    const hubs =
      ids.length === 0
        ? []
        : await this.sql<DirectHubRow[]>`
            SELECT id, name, owner_id FROM hub.hubs
             WHERE space_id = ${actor.requireSpace()} AND id = ANY(${ids}::uuid[])
             ORDER BY name, id`;
    return new HubDirectView(hubs, (id) => this.links.directOf(id));
  }
}
