import { OriginRule } from './origin-rule';

/** 더해 달라고 할 줄과 그 줄이 덮는 실제로 막힌 출처 */
export type OriginAsk = { line: string; seen: string[] };

// 막힌 출처를 허용 출처 줄로 묶는다 (2026-11-30, 사용자 "이런 것도 자동으로 승인 요청을 보내고 내가 승인하는 형태로").
// 네이버 지도처럼 한 회사의 하위 도메인 여럿(map · booking · s.pstatic · ssl.pstatic)이 막히면 줄 하나씩 묻지 않고
// 등록 도메인마다 https://*.도메인 한 줄로 묶는다. 묶는 때: 같은 등록 도메인의 막힌 출처가 둘 이상이거나, 사이트에
// 이미 그 도메인의 출처가 있을 때(같은 회사). 하나뿐인 새 도메인은 그 출처만, 공용 호스팅 · http · 포트가 있으면 묶지 않는다.
// 와일드카드는 도메인 자신을 덮지 않으므로 도메인 자신이 막혔으면 그 출처도 따로 적는다. 이미 허락한 출처는 뺀다
// biome-ignore lint/complexity/noStaticOnlyClass: 묶기 규칙 한 곳
export class OriginGroups {
  static suggest(blocked: readonly string[], existing: readonly string[]): OriginAsk[] {
    const left = [...new Set(blocked)].filter(
      (o) => URL.canParse(o) && !OriginRule.allows(existing, o),
    );
    const groups = new Map<string, string[]>();
    const single: string[] = [];
    for (const origin of left) {
      const url = new URL(origin);
      const reg = OriginRule.registrable(url.hostname);
      const wildable =
        reg.wild && url.protocol === 'https:' && url.port === '' && url.hostname !== reg.domain;
      if (!wildable || OriginRule.problem(`https://*.${reg.domain}`) !== null) {
        single.push(origin);
        continue;
      }
      groups.set(reg.domain, [...(groups.get(reg.domain) ?? []), origin]);
    }
    const asks: OriginAsk[] = [];
    for (const [domain, origins] of groups) {
      const known = OriginRule.sameDomain(existing, `https://${domain}`);
      if (origins.length >= 2 || known) asks.push({ line: `https://*.${domain}`, seen: origins });
      else single.push(...origins);
    }
    for (const origin of single) asks.push({ line: origin, seen: [origin] });
    // 막힌 순서대로 (처음 막힌 출처가 앞)
    const at = (a: OriginAsk) => Math.min(...a.seen.map((o) => left.indexOf(o)));
    return asks.sort((a, b) => at(a) - at(b));
  }
}
