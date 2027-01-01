import type { OftenSite } from '../walk/visit-book';

/** 서버가 아는 서비스 하나 (docs/MCP.md 13.9) */
export interface KnownService {
  readonly title: string;
  readonly domains: readonly string[];
  /** 둘러보기의 분류. 회사가 직접 만든 MCP가 없으면 null */
  readonly kind: string | null;
  readonly does: string;
  readonly added: boolean;
}

/** 권하는 것 하나. mcp(공식 MCP로 바꾸기) · walk(메뉴 알아보기) */
export interface SitePick extends OftenSite {
  readonly title: string;
  readonly way: 'mcp' | 'walk';
}

/** 한 번에 권하는 수 */
const PICKS_MAX = 2;
/** 일하는 화면이 아니라 찾거나 보는 곳 */
const PORTALS = new Set(
  'google.com naver.com search.naver.com daum.net search.daum.net bing.com youtube.com duckduckgo.com'.split(
    ' ',
  ),
);

const under = (site: string, domain: string) => site === domain || site.endsWith(`.${domain}`);

/** 그 사이트의 서비스. 더 긴 도메인이 먼저 (mail.naver.com은 네이버가 아니라 네이버 메일) */
export function serviceOf(site: string, known: readonly KnownService[]): KnownService | null {
  const all = known.flatMap((s) => s.domains.map((domain) => ({ s, domain })));
  const [best] = all
    .filter(({ domain }) => under(site, domain))
    .sort((a, b) => b.domain.length - a.domain.length);
  return best?.s ?? null;
}

/** 자주 쓰는 곳에서 권할 것 고르기 (docs/MCP.md 13.9). 공식 MCP가 있으면 그것을, 없으면 메뉴 알아보기를 */
export function pickSites(
  often: readonly OftenSite[],
  known: readonly KnownService[],
  /** 서비스를 더할 수 있는 앱인가 (관리자) */
  canAdd: boolean,
  walked: (site: string) => boolean,
): SitePick[] {
  return often
    .flatMap((o): SitePick[] => {
      const service = serviceOf(o.site, known);
      const title = service?.title ?? o.site;
      // 이미 MCP를 더했다
      if (service?.added) return [];
      if (service?.kind && canAdd) return [{ ...o, title, way: 'mcp' }];
      return PORTALS.has(o.site) || walked(o.site) ? [] : [{ ...o, title, way: 'walk' }];
    })
    .slice(0, PICKS_MAX);
}
