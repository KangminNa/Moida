import {
  Actor,
  Read,
  RuleViolation,
  SourceTier,
  type Work,
} from '../../../apps/server/src/plugin-api';
import type { SearchLookup } from './search-lookup';
import { type SearchAsk, SearchQuery } from './search-query';
import { type RatedHit, SearchView } from './views';

// MCP web_search (Moida 2 찾기): 에이전트의 웹 검색 길 하나. 서버가 검색어를 거르고(SearchQuery) 회사를 부르고(SearchLookup),
// 결과마다 출처 등급을 붙이고 피할 사이트를 뺀다. 쓴 검색어는 그 일의 출처 장부에 남긴다 (work.noteSource, 플러그인 API 0.25).
// 에이전트(작업 토큰)만 부른다: 검색어가 바깥으로 나간다 (Actor.AGENT_OUT)
export class WebSearch extends Read<SearchAsk> {
  readonly name = 'search';
  readonly allow = Actor.AGENT_OUT;
  private static readonly DAY_MS = 86_400_000;

  constructor(
    private readonly lookup: SearchLookup,
    private readonly blocked: readonly string[],
    private readonly trusted: readonly string[],
  ) {
    super();
  }

  input(raw: unknown): SearchAsk {
    return this.fields(raw, (f) => ({
      query: f.text('query', SearchQuery.MAX),
      freshDays: f.optionalInteger('fresh_days', 1, 3650),
      site: f.optionalText('site', 100),
    }));
  }

  async run(work: Work, actor: Actor, ask: SearchAsk): Promise<SearchView> {
    const taskId = actor.runTask();
    if (taskId === null) throw new RuleViolation('웹 검색은 에이전트의 일에서만 불러요');
    const query = SearchQuery.check(ask.query);
    const site = SearchQuery.site(ask.site);
    const full = site ? `${query} site:${site}` : query;
    const now = new Date();
    const since =
      ask.freshDays === null ? null : new Date(now.getTime() - ask.freshDays * WebSearch.DAY_MS);
    await work.noteSource({ kind: 'query', query: full });
    const key = `${full}|${ask.freshDays ?? ''}`;
    const hits = await this.lookup.answer(taskId, key, (g) => g.search(full, since, now));
    const kept: RatedHit[] = [];
    for (const hit of hits) {
      const host = SourceTier.hostOf(hit.url);
      if (host === null || this.blocked.some((d) => SourceTier.under(host, d))) continue;
      kept.push({
        ...hit,
        tier: SourceTier.of(hit.url),
        trusted: this.trusted.some((d) => SourceTier.under(host, d)),
      });
    }
    return new SearchView(full, kept, hits.length - kept.length);
  }
}
