import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { SaveArticleInput, WriteIdInput } from './article.input';
import { ArticleQuery } from './article.query';
import { ArticleService } from './article.service';
import type { PopulationView, SavedArticleView } from './article.view';
import { ArticleCheck } from './article-check.policy';

// 검색 글 일의 MCP 도구 (docs/검색.md 13b). 글 일(search_write)의 작업 토큰은 이 둘만 본다 (task-kinds.json의 tools),
// 그 토큰의 읽기 허락(writeId)이 그 글 일 하나에만 닿게 한다. 설명 · 칸 설명은 search.tools.ko.json에

/** 모집단 읽기 */
@Injectable()
export class SearchPopulationTool extends BaseTool {
  readonly name = 'search_population';
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { write_id: { type: 'string', format: 'uuid' } },
    required: ['write_id'],
  };

  constructor(private readonly query: ArticleQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<PopulationView> {
    return this.query.population(actor, WriteIdInput.from(raw));
  }
}

/** 글 내기 */
@Injectable()
export class SaveArticleTool extends BaseTool {
  readonly name = 'save_article';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      write_id: { type: 'string', format: 'uuid' },
      request_id: { type: 'string', maxLength: 100 },
      title: { type: 'string', maxLength: ArticleCheck.TITLE_MAX },
      lead: { type: 'string', maxLength: ArticleCheck.LEAD_MAX },
      glance: {
        type: 'array',
        maxItems: ArticleCheck.GLANCE.max,
        items: { type: 'string', maxLength: ArticleCheck.GLANCE.chars },
      },
      items: {
        type: 'array',
        maxItems: ArticleCheck.ITEMS.max,
        items: {
          type: 'object',
          properties: {
            card_id: { type: 'string', format: 'uuid' },
            title: { type: 'string', maxLength: ArticleCheck.ITEMS.title },
            lines: {
              type: 'array',
              maxItems: ArticleCheck.ITEMS.lines,
              items: { type: 'string', maxLength: ArticleCheck.ITEMS.chars },
            },
          },
          required: ['card_id', 'title', 'lines'],
        },
      },
      related: {
        type: 'array',
        maxItems: ArticleCheck.RELATED_MAX,
        items: { type: 'string', format: 'uuid' },
      },
      brief: {
        type: 'array',
        maxItems: ArticleCheck.BRIEF.max,
        items: { type: 'string', maxLength: ArticleCheck.BRIEF.chars },
      },
    },
    required: ['write_id', 'request_id', 'title', 'lead', 'glance', 'items'],
  };

  constructor(private readonly service: ArticleService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SavedArticleView> {
    return this.service.save(actor, SaveArticleInput.from(raw));
  }
}
