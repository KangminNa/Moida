import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { HubQuery } from '../computer/hub.query';
import { AddSiteInput, SiteIdInput } from './my-site.input';
import { MySiteService } from './my-site.service';
import { SitesHereView } from './my-site.view';

// Moida 앱의 연결 화면만 쓴다 (docs/MCP.md 13장): 권한 hub는 앱의 로그인에만 있어 Moda에는 보이지 않는다. 팀원의 앱도 쓴다

/** sites_here: 이 컴퓨터에 더한 사이트 */
@Injectable()
export class SitesHereTool extends BaseTool {
  readonly name = 'sites_here';
  override readonly team = true;
  readonly scope = Actor.HUB;
  readonly readOnly = true;
  override readonly polled = true;
  readonly inputSchema = { properties: {} };

  constructor(private readonly hubs: HubQuery) {
    super();
  }

  async handle(actor: Actor): Promise<SitesHereView> {
    const id = await this.hubs.ownId(actor);
    return new SitesHereView(id === null ? [] : (await this.hubs.one(actor, id)).toJSON().sites);
  }
}

@Injectable()
export class SiteAddTool extends BaseTool {
  readonly name = 'site_add';
  override readonly team = true;
  readonly scope = Actor.HUB;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      name: { type: 'string', maxLength: 40 },
      url: { type: 'string', maxLength: 2000 },
    },
    required: ['url'],
  };

  constructor(private readonly service: MySiteService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<SitesHereView> {
    const hub = await this.service.add(actor, AddSiteInput.fromApp(raw));
    return new SitesHereView(hub.toJSON().sites);
  }
}

@Injectable()
export class SiteRemoveTool extends BaseTool {
  readonly name = 'site_remove';
  override readonly team = true;
  readonly scope = Actor.HUB;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: { site_id: { type: 'string', format: 'uuid' } },
    required: ['site_id'],
  };

  constructor(private readonly service: MySiteService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<SitesHereView> {
    const hub = await this.service.remove(actor, SiteIdInput.fromApp(raw));
    return new SitesHereView(hub.toJSON().sites);
  }
}
