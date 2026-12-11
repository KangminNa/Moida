import { Injectable } from '@nestjs/common';
import { Actor, AgentActor, BaseQuery, Database } from '../../platform';
import { SkillQuery } from '../skill/skill.query';
import type { ReadUrlInput } from './web.input';
import { WebPageView } from './web.view';
import { WebPageGateway } from './web-page.gateway';
import { WebReach } from './web-reach.policy';
import { WebWall } from './web-wall.policy';

// 주소 읽기 (MCP read_url, 작업 토큰). 목줄은 WebReach, 내부망 막기와 받기는 WebPageGateway.
// 바깥 호출을 기다리는 동안 트랜잭션을 열지 않는다.
@Injectable()
export class WebQuery extends BaseQuery {
  private static readonly HTML = /^(text\/html|application\/xhtml\+xml)\b/i;
  constructor(
    db: Database,
    private readonly pages: WebPageGateway,
    /** 답에 함께 싣는 알림의 글 (지시문 틀) */
    private readonly skills: SkillQuery,
  ) {
    super(db);
  }

  async readUrl(actor: Actor, req: ReadUrlInput): Promise<WebPageView> {
    const agent = AgentActor.require(actor);
    const page = await this.pages.read(req.url, (url) => WebReach.assertAllowed(url));
    const prompts = await this.skills.prompts(actor, agent.spaceId);
    // 받은 것이 본문인지 알린다 (WebWall): 껍데기면 서버 브라우저로 읽는 길(browser_read, 2026-11-24),
    // 로그인 · 확인 화면이면 본문이 아니라는 것 (2026-12-11, Agent Reach)
    const content = WebWall.of(page.title, page.text, WebQuery.HTML.test(page.contentType));
    const extra = { shell: 'read-url-shell', wall: 'read-url-wall', page: '' }[content];
    const note = [prompts.fill('read-url-note'), extra ? prompts.fill(extra) : '']
      .filter(Boolean)
      .join('\n');
    return new WebPageView(
      page.url,
      page.title,
      page.text,
      page.truncated,
      page.contentType,
      content,
      note,
    );
  }
}
