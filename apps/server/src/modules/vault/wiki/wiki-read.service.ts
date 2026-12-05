import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database } from '../../platform';
import type { WikiIdInput } from './wiki.input';
import { WikiQuery } from './wiki.query';
import { WikiRepository } from './wiki.repository';
import type { ToolWikiView } from './wiki.view';

// 에이전트의 wiki 읽기 (MCP get_wiki, S7 AI 참고 · docs/검색.md 13g): 읽을 수 있는지 본 뒤 읽고,
// 작업 토큰이면 그 작업이 이 wiki를 읽었다고 한 번 적는다. wiki 점수가 쓰임으로 센다 (WikiScoreQuery.uses).
// 기기 · 관리자의 읽기는 적지 않는다 (일의 근거가 된 읽기만)
@Injectable()
export class WikiReadService extends BaseService {
  constructor(
    db: Database,
    private readonly wikis: WikiQuery,
  ) {
    super(db);
  }

  async read(actor: Actor, req: WikiIdInput): Promise<ToolWikiView> {
    const view = await this.wikis.note(actor, req);
    const taskId = actor.runTask();
    const spaceId = actor.spaceId;
    if (taskId !== null && spaceId !== null)
      await this.transaction((tx) => new WikiRepository(tx).noteRead(spaceId, req.id, taskId));
    return view;
  }
}
