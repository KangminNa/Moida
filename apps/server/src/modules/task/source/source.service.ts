import { Injectable, type OnModuleInit } from '@nestjs/common';
import { type Actor, BaseService, Database, PluginSources } from '../../platform';
import type { ReadUrlInput } from '../web/web.input';
import { WebQuery } from '../web/web.query';
import type { WebPageView } from '../web/web.view';
import { Source } from './source';
import { SourceRepository } from './source.repository';

// 출처 장부 쓰기 (Moida 2 찾기 F2): read_url로 읽은 페이지를 그 일에 남기고, 기능 패키지(web-search · browser-tabs)의
// work.noteSource가 같은 표에 쓰도록 platform PluginSources에 기록을 등록한다. 작업 토큰이 아닌 부름은 남기지 않는다
@Injectable()
export class SourceService extends BaseService implements OnModuleInit {
  constructor(
    db: Database,
    private readonly web: WebQuery,
    private readonly plugins: PluginSources,
  ) {
    super(db);
  }

  onModuleInit(): void {
    this.plugins.register(async (sql, spaceId, taskId, via, source) => {
      const repo = new SourceRepository(sql);
      if (source.kind === 'page' && (await repo.seen(taskId, via, source.url))) return;
      await repo.save(Source.of(spaceId, taskId, via, source, new Date()));
    });
  }

  /** MCP read_url: 서버가 페이지를 열어 글자만 주고, 그 일의 출처 장부에 남긴다 (리다이렉트 뒤 주소 · 준 주소) */
  async readUrl(actor: Actor, req: ReadUrlInput): Promise<WebPageView> {
    const view = await this.web.readUrl(actor, req);
    const taskId = actor.runTask();
    if (taskId === null || actor.spaceId === null) return view;
    const page = view.toJSON();
    const spaceId = actor.spaceId;
    await this.transaction((tx) =>
      new SourceRepository(tx).save(
        Source.of(
          spaceId,
          taskId,
          Source.READ_URL,
          { kind: 'page', url: page.url, title: page.title, asked: req.url.href },
          new Date(),
        ),
      ),
    );
    return view;
  }
}
