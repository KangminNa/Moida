import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { HubQuery } from './hub.query';
import type { HubListView } from './hub.view';

// hub_list (H1 2026-12-17): Moda가 맡기기 전에 허브 · 손 · 권한 · 연결을 본다. 설명은 hub.tools.ko.json
@Injectable()
export class HubListTool extends BaseTool {
  readonly name = 'hub_list';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = { properties: {} };

  constructor(private readonly query: HubQuery) {
    super();
  }

  handle(actor: Actor): Promise<HubListView> {
    return this.query.list(actor);
  }
}
