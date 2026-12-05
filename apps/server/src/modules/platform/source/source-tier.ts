import TIERS from './source-tiers.json';

/** 출처 등급: 공식 · 원문 · 언론 · 커뮤니티 · 모름 */
export type SourceTierName = 'official' | 'primary' | 'press' | 'community' | 'unknown';

/** 등급 하나의 규칙 (source-tiers.json) */
type TierRule = { suffix: readonly string[]; prefix: readonly string[]; hosts: readonly string[] };

// 출처 등급 (Moida 2 찾기 F3, 2026-12-02): 주소의 도메인만 보고 서버가 정한다 (AI가 정하지 않는다). 상태 없음.
// 규칙은 source-tiers.json 한 파일: 위에서부터 처음 맞는 등급, 맞는 것이 없으면 unknown. 도메인 규칙이라 틀릴 수 있다
// (같은 회사의 공식 블로그가 커뮤니티 호스트에 있을 때 등). task의 출처 장부와 기능 패키지(browser-tabs)가 함께 쓴다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. task와 기능 패키지가 함께 쓴다
export class SourceTier {
  static readonly ORDER: readonly SourceTierName[] = [
    'official',
    'primary',
    'press',
    'community',
    'unknown',
  ];
  private static readonly RULES = TIERS as unknown as Record<string, TierRule>;

  /** 주소의 등급. 주소가 아니면 unknown */
  static of(url: string): SourceTierName {
    const host = SourceTier.hostOf(url);
    if (host === null) return 'unknown';
    for (const tier of SourceTier.ORDER) {
      const rule = SourceTier.RULES[tier];
      if (rule && SourceTier.matches(host, rule)) return tier;
    }
    return 'unknown';
  }

  /** 믿을 만한가: 공식 · 원문 · 언론 (핵심 주장의 출처 하나로 넉넉한 등급) */
  static strong(tier: string): boolean {
    return tier === 'official' || tier === 'primary' || tier === 'press';
  }

  /** 호스트 (소문자, www. 뺌). 주소가 아니면 null */
  static hostOf(url: string): string | null {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return host.startsWith('www.') ? host.slice(4) : host;
    } catch {
      return null;
    }
  }

  /** 호스트가 도메인이거나 그 아래인가 */
  static under(host: string, domain: string): boolean {
    const d = domain.toLowerCase().replace(/^www\./, '');
    return host === d || host.endsWith(`.${d}`);
  }

  private static matches(host: string, rule: TierRule): boolean {
    return (
      rule.suffix.some((s) => host.endsWith(s)) ||
      rule.prefix.some((p) => host.startsWith(p)) ||
      rule.hosts.some((h) => SourceTier.under(host, h))
    );
  }
}
