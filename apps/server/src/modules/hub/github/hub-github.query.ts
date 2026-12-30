import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database } from '../../platform';
import { HubQuery } from '../computer/hub.query';
import { HubLinks } from '../link/hub-links';
import { GithubBoard } from './github-board';
import { HubGithubView } from './hub-github.view';

// 그 컴퓨터로 저장소 받기의 지금 모습 (docs/허브.md 5d-8). 표가 아니라 메모리(GithubBoard)에서 읽는다. 그 컴퓨터의 주인만
@Injectable()
export class HubGithubQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly hubs: HubQuery,
    private readonly links: HubLinks,
    private readonly board: GithubBoard,
  ) {
    super(db);
  }

  async view(actor: Actor, hubId: string): Promise<HubGithubView> {
    actor.assertPerson();
    await this.hubs.gateOf(actor, hubId);
    return new HubGithubView(this.links.online(hubId), this.board.of(hubId));
  }
}
