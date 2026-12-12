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
import { ProjectStart } from '../project/project-start';
import { WebFind } from './web-find';
import type { CreateWebFindInput, FileWebFindInput, WebFindResultInput } from './web-find.input';
import { WebFindQuery } from './web-find.query';
import { WebFindRepository } from './web-find.repository';
import { WebFindToolView, type WebFindView } from './web-find.view';

// 찾기 쓰기 (2026-12-12). 관리자가 물음을 내면 찾기 한 줄과 리서처 에이전트의 일(task.task.requested)을 같은 트랜잭션에,
// 에이전트는 그 일의 작업 토큰(payload webFindId를 봉인한 읽기 허락)으로만 결과를 쓴다
@Injectable()
export class WebFindService extends EntityService<WebFind> {
  private static readonly CREATE = 'create_web_find';
  private static readonly FILE = 'file_web_find';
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

  /** 같은 requestId는 처음 만든 찾기. followsId면 그 찾기에 이어 묻는다 */
  async create(actor: Actor, req: CreateWebFindInput): Promise<WebFindView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const browser = this.plugins.packageTools().some((t) => t.name === WebFindService.READ_TOOL);
    // 앞 찾기가 끝났는지는 그 일의 상태로 (일이 실패해도 끝)
    const prev = req.followsId === null ? null : await this.query.one(actor, req.followsId);
    const finished = prev !== null && ['done', 'failed'].includes(prev.toJSON().state);
    const id = await this.transaction(async (tx) => {
      const once = Idempotency.forActor(tx, actor, req.requestId, WebFindService.CREATE);
      const before = await once.previous();
      if (before) return String(before.webFindId);
      const now = new Date();
      const finds = this.store(tx);
      const find =
        req.followsId === null
          ? WebFind.open(spaceId, req.q, req.conditions ?? [], browser, now)
          : await this.follow(finds, spaceId, req, req.followsId, finished, browser, now);
      await finds.save(find);
      await once.remember({ webFindId: find.id });
      return find.id;
    });
    return this.query.one(actor, id);
  }

  /**
   * 흐름 전체를 프로젝트로 (관리자). projectId면 그 프로젝트(보관한 것은 안 됨), 아니면 새 프로젝트(이름은 name이나 첫 물음).
   * 끝난 차례가 있으면 문서를 프로젝트 폴더에 남긴다 (task.web_find.filed → drive)
   */
  async file(actor: Actor, req: FileWebFindInput): Promise<WebFindView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const once = Idempotency.forActor(tx, actor, req.requestId, WebFindService.FILE);
      if (await once.previous()) return;
      const finds = this.store(tx);
      const thread = await finds.lockThread(spaceId, req.id);
      if (thread.length === 0) throw new NotFound('찾기를 찾을 수 없어요');
      const now = new Date();
      const start = new ProjectStart(tx);
      const name =
        req.projectId === null
          ? WebFind.projectNameOf(thread, req.name)
          : await start.existing(spaceId, req.projectId);
      const projectId = req.projectId ?? (await start.open(spaceId, name, now));
      WebFind.fileThread(thread, projectId, name, now);
      for (const find of thread) await finds.save(find);
      await once.remember({ projectId });
    });
    return this.query.one(actor, req.id);
  }

  private async follow(
    finds: WebFindRepository,
    spaceId: string,
    req: CreateWebFindInput,
    followsId: string,
    finished: boolean,
    browser: boolean,
    now: Date,
  ): Promise<WebFind> {
    const thread = await finds.lockThread(spaceId, followsId);
    const at = thread.findIndex((f) => f.id === followsId);
    if (at < 0) throw new NotFound('찾기를 찾을 수 없어요');
    return WebFind.follow(
      thread.slice(0, at + 1),
      finished,
      at < thread.length - 1,
      req.q,
      req.conditions,
      req.logins,
      browser,
      now,
    );
  }

  /** MCP web_find_result: 그 찾기 일의 작업 토큰만 (payload webFindId), 아니면 404 */
  async report(actor: Actor, req: WebFindResultInput): Promise<WebFindToolView> {
    if (!actor.mayRead(req.webFindId)) throw new NotFound('없는 찾기예요');
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const finds = this.store(tx);
      const find = await finds.lock(spaceId, req.webFindId);
      find.report(req.result, req.done, new Date());
      // 프로젝트로 정리한 흐름이면 끝날 때 문서를 다시 낸다
      if (req.done && find.filed)
        WebFind.refile(
          (await finds.lockThread(spaceId, find.id)).map((f) => (f.id === find.id ? find : f)),
        );
      await finds.save(find);
      return find.toolView();
    });
  }
}
