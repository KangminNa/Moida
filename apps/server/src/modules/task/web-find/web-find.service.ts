import { Injectable } from '@nestjs/common';
import {
  type Actor,
  Database,
  EntityService,
  Idempotency,
  NotFound,
  PluginRegistry,
  type Sql,
} from '../../platform';
import { WebFind } from './web-find';
import type { CreateWebFindInput, WebFindResultInput } from './web-find.input';
import { WebFindQuery } from './web-find.query';
import { WebFindRepository } from './web-find.repository';
import { WebFindToolView, type WebFindView } from './web-find.view';

// 찾기 쓰기 (2026-12-12). 관리자가 물음을 내면 찾기 한 줄과 리서처 에이전트의 일(task.task.requested)을 같은 트랜잭션에,
// 에이전트는 그 일의 작업 토큰(payload webFindId를 봉인한 읽기 허락)으로만 결과를 쓴다
@Injectable()
export class WebFindService extends EntityService<WebFind> {
  private static readonly CREATE = 'create_web_find';
  /** 서버 브라우저로 읽는 도구 (browser-tabs). 없으면 찾기를 열지 않는다 */
  private static readonly READ_TOOL = 'browser_read';

  constructor(
    db: Database,
    private readonly plugins: PluginRegistry,
    private readonly query: WebFindQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): WebFindRepository {
    return new WebFindRepository(tx);
  }

  /** 같은 requestId는 처음 만든 찾기 */
  async create(actor: Actor, req: CreateWebFindInput): Promise<WebFindView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const browser = this.plugins.packageTools().some((t) => t.name === WebFindService.READ_TOOL);
    const id = await this.transaction(async (tx) => {
      const once = Idempotency.forActor(tx, actor, req.requestId, WebFindService.CREATE);
      const before = await once.previous();
      if (before) return String(before.webFindId);
      const find = WebFind.open(spaceId, req.q, req.conditions, browser, new Date());
      await this.store(tx).save(find);
      await once.remember({ webFindId: find.id });
      return find.id;
    });
    return this.query.one(actor, id);
  }

  /** MCP web_find_result: 그 찾기 일의 작업 토큰만 (payload webFindId), 아니면 404 */
  async report(actor: Actor, req: WebFindResultInput): Promise<WebFindToolView> {
    if (!actor.mayRead(req.webFindId)) throw new NotFound('없는 찾기예요');
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const finds = this.store(tx);
      const find = await finds.lock(spaceId, req.webFindId);
      find.report(req.result, req.done, new Date());
      await finds.save(find);
      return find.toolView();
    });
  }
}
