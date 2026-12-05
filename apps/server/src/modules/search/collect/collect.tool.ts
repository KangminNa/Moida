import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { Card } from '../card/card';
import { CollectIdInput, FinishCollectInput } from './collect.input';
import { CollectQuery } from './collect.query';
import { CollectService } from './collect.service';
import type { CollectBriefView, FinishedCollectView } from './collect.view';

// 수집 일(search_collect)의 MCP 도구 (docs/검색.md 13e). 그 작업 토큰은 이 둘과 read_url · save_card만 본다 (검색은 CLI의 웹 검색, 2026-12-05)
// (task-kinds.json의 tools), 읽기 허락(collectId)이 그 수집 하나에만 닿게 한다. 설명 · 칸 설명은 search.tools.ko.json에

/** 무엇을 모을지 읽기 */
@Injectable()
export class SearchCollectBriefTool extends BaseTool {
  readonly name = 'search_collect_brief';
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { collect_id: { type: 'string', format: 'uuid' } },
    required: ['collect_id'],
  };

  constructor(private readonly query: CollectQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<CollectBriefView> {
    return this.query.brief(actor, CollectIdInput.from(raw));
  }
}

/** 수집 마치기 */
@Injectable()
export class FinishCollectTool extends BaseTool {
  readonly name = 'finish_collect';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      collect_id: { type: 'string', format: 'uuid' },
      category: { type: 'string', maxLength: Card.CATEGORY_MAX },
      region: { type: 'string', pattern: '^([0-9]{2,10})?$' },
      note: { type: 'string', maxLength: FinishCollectInput.NOTE_MAX },
    },
    required: ['collect_id'],
  };

  constructor(private readonly service: CollectService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<FinishedCollectView> {
    return this.service.finish(actor, FinishCollectInput.from(raw));
  }
}
