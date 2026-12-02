import { BaseGateway, ExternalFailure } from '../../../apps/server/src/plugin-api';

/** 검색 결과 하나 (회사마다 다른 응답을 이 모양으로 맞춘다). date는 YYYY-MM-DD, 모르면 null */
export type SearchHit = { title: string; url: string; snippet: string; date: string | null };

/**
 * 검색 회사 API (Moida 2 찾기). 지금은 Brave Search API 하나:
 *   GET <주소>/res/v1/web/search?q=&count=&freshness=YYYY-MM-DDtoYYYY-MM-DD, 머리글 X-Subscription-Token.
 * 키는 머리글로만 간다: 오류 글에 주소 · 머리글을 넣지 않는다. 응답 모양은 이 환경에서 실제 회사로 확인하지 못했다
 * (공개 문서의 모양 web.results[] · title · url · description · page_age)
 */
export class SearchGateway extends BaseGateway {
  static readonly BRAVE = 'https://api.search.brave.com';
  protected readonly name = '웹 검색';
  protected override readonly timeoutMs = 8_000;
  private static readonly COUNT = 10;

  constructor(
    private readonly key: string,
    private readonly base: string = SearchGateway.BRAVE,
  ) {
    super();
  }

  async search(query: string, since: Date | null, now: Date): Promise<SearchHit[]> {
    const params = new URLSearchParams({ q: query, count: String(SearchGateway.COUNT) });
    if (since) params.set('freshness', `${SearchGateway.day(since)}to${SearchGateway.day(now)}`);
    const body = await this.call(async (signal) => {
      const res = await fetch(`${this.base.replace(/\/+$/, '')}/res/v1/web/search?${params}`, {
        headers: { accept: 'application/json', 'x-subscription-token': this.key },
        signal,
        redirect: 'error',
      });
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      return { status: res.status, json };
    });
    if (body.status < 200 || body.status >= 300 || body.json === null)
      throw new ExternalFailure(`검색 회사가 거절했어요: ${body.status}`);
    const web = (body.json.web ?? {}) as Record<string, unknown>;
    const results = Array.isArray(web.results) ? web.results : [];
    return results.flatMap((raw) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const url = typeof r.url === 'string' ? r.url : '';
      if (!/^https?:\/\//.test(url)) return [];
      return [
        {
          title: SearchGateway.text(r.title, 200),
          url: url.slice(0, 2000),
          snippet: SearchGateway.text(r.description, 400).replace(/<[^>]+>/g, ''),
          date: SearchGateway.dateOf(r.page_age),
        },
      ];
    });
  }

  private static day(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  private static dateOf(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const found = /^(\d{4}-\d{2}-\d{2})/.exec(value);
    return found?.[1] ?? null;
  }

  private static text(value: unknown, max: number): string {
    return typeof value === 'string' ? value.trim().slice(0, max) : '';
  }
}
