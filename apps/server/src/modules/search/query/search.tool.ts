import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { SearchInput } from './search.input';
import { SearchService } from './search.service';
import type { SearchResultView } from './search.view';

// 에이전트 · 연결한 AI 도구의 검색 (docs/검색.md 13.3). 방문자와 같은 흐름, 읽기 권한(read_all)이면 비공개 카드까지.
// 설명 · 칸 설명은 search.tools.ko.json에
@Injectable()
export class SearchCardsTool extends BaseTool {
  readonly name = 'search_cards';
  readonly scope = Actor.READ_PUBLIC;
  override readonly orScope = Actor.READ_ALL;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      q: { type: 'string', maxLength: SearchInput.Q_MAX },
      limit: { type: 'integer', minimum: 1, maximum: SearchInput.LIMIT_MAX },
    },
    required: ['q'],
  };

  constructor(private readonly searches: SearchService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SearchResultView> {
    return this.searches.search(actor, SearchInput.from(raw), null);
  }
}
