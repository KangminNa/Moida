// 사이트의 허용 출처 한 줄의 규칙 (2026-11-29, 러너 apps/runner/src/origin-rule.ts와 같은 규칙):
//   https://호스트[:포트] · http://호스트[:포트]  그 출처 하나
//   https://*.등록도메인                          그 도메인 아래의 모든 하위 도메인 (https만, 포트 없음, 도메인 자신은 아님)
// 그림 서버처럼 하위 도메인이 많은 곳(scontent-*.cdninstagram.com)을 10개 한도 안에서 허락하려고 와일드카드를 둔다.
// 최상위(*.com) · 공개 접미사(*.co.kr) · 남이 올린 것을 그대로 내주는 공용 호스팅(*.github.io · *.amazonaws.com …)은 받지 않는다.
// Playwright MCP --allowed-origins가 https://*.도메인을 https://*.도메인/** 무늬로 바꿔 같은 범위를 허락한다 (originOrHostGlob)
// biome-ignore lint/complexity/noStaticOnlyClass: 허용 출처 규칙 한 곳
export class OriginRule {
  static readonly EXACT = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/;
  private static readonly WILD =
    /^https:\/\/\*\.((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})$/;
  /** 와일드카드를 걸 수 없는 도메인: 두 단계 공개 접미사와 공용 호스팅 (모자란 것은 두 단계 미만 규칙과 관리자 승인이 막는다) */
  private static readonly SHARED = new Set([
    'co.kr',
    'or.kr',
    'go.kr',
    'ac.kr',
    'ne.kr',
    're.kr',
    'pe.kr',
    'ms.kr',
    'hs.kr',
    'es.kr',
    'sc.kr',
    'kg.kr',
    'mil.kr',
    'co.uk',
    'org.uk',
    'ac.uk',
    'gov.uk',
    'me.uk',
    'ltd.uk',
    'plc.uk',
    'net.uk',
    'co.jp',
    'ne.jp',
    'or.jp',
    'ac.jp',
    'go.jp',
    'com.au',
    'net.au',
    'org.au',
    'gov.au',
    'edu.au',
    'com.cn',
    'net.cn',
    'org.cn',
    'gov.cn',
    'com.br',
    'com.tw',
    'com.hk',
    'com.sg',
    'co.in',
    'co.nz',
    'com.mx',
    'co.za',
    'github.io',
    'githubusercontent.com',
    'gitlab.io',
    'vercel.app',
    'netlify.app',
    'pages.dev',
    'workers.dev',
    'herokuapp.com',
    'web.app',
    'firebaseapp.com',
    'appspot.com',
    'blogspot.com',
    'cloudfront.net',
    'amazonaws.com',
    'azurewebsites.net',
    'azureedge.net',
    'windows.net',
    'onrender.com',
    'fly.dev',
    'glitch.me',
    'repl.co',
    'ngrok.io',
    'ngrok-free.app',
    'trycloudflare.com',
    'r2.dev',
    'storage.googleapis.com',
    'googleusercontent.com',
  ]);

  /** 나라 공개 접미사(co.kr · com.au …)의 앞 칸: 공용 호스팅과 가른다 */
  private static readonly PUBLIC_SECOND = new Set([
    'co',
    'or',
    'go',
    'ac',
    'ne',
    're',
    'pe',
    'ms',
    'hs',
    'es',
    'sc',
    'kg',
    'mil',
    'org',
    'gov',
    'me',
    'ltd',
    'plc',
    'net',
    'edu',
    'com',
  ]);

  /** 한 줄이 허용 출처 모양인가. 틀렸으면 까닭, 맞으면 null */
  static problem(entry: string): string | null {
    if (OriginRule.EXACT.test(entry)) return null;
    const wild = OriginRule.WILD.exec(entry);
    if (!wild) return '출처는 https://호스트(경로 없이)나 https://*.도메인 모양이에요';
    const domain = wild[1] ?? '';
    if (OriginRule.SHARED.has(domain))
      return `*.${domain}처럼 여러 사람이 쓰는 도메인 전체는 허락하지 않아요`;
    return null;
  }

  /** 허용 출처 목록이 이 주소(또는 출처)를 허락하는가 */
  static allows(entries: readonly string[], urlOrOrigin: string): boolean {
    if (!URL.canParse(urlOrOrigin)) return false;
    const url = new URL(urlOrOrigin);
    if (entries.includes(url.origin)) return true;
    if (url.protocol !== 'https:' || url.port !== '') return false;
    return entries.some((e) => {
      const wild = OriginRule.WILD.exec(e);
      return wild !== null && url.hostname.endsWith(`.${wild[1]}`);
    });
  }

  /**
   * 호스트의 등록 도메인 (막힌 출처 묶기 · 같은 회사 판정, 2026-11-30). 두 단계 공개 접미사(co.kr …)면 한 칸 더 붙이고,
   * 공용 호스팅 아래면 호스트 자신을 돌려주고 묶지 않는다(wild false). 한 칸짜리 이름은 묶지 않는다
   */
  static registrable(host: string): { domain: string; wild: boolean } {
    const labels = host.toLowerCase().split('.');
    // IP 주소 · 한 칸짜리 이름은 그 자신 (10.0.0.1과 192.168.0.1이 같은 도메인이 되지 않게)
    if (labels.length < 2 || /^[\d.]+$/.test(host) || host.includes(':'))
      return { domain: host, wild: false };
    for (let i = 0; i < labels.length - 1; i++) {
      const suffix = labels.slice(i).join('.');
      if (!OriginRule.SHARED.has(suffix)) continue;
      // 나라 공개 접미사(co.kr · com.au …): 그 앞 한 칸까지가 등록 도메인
      if (OriginRule.PUBLIC_SECOND.has(suffix.split('.')[0] ?? '') && i > 0)
        return { domain: labels.slice(i - 1).join('.'), wild: true };
      return { domain: host, wild: false };
    }
    return { domain: labels.slice(-2).join('.'), wild: true };
  }

  /** 허용 출처 한 줄의 등록 도메인 (와일드카드면 그 도메인, 출처면 호스트의 등록 도메인) */
  private static domainOfEntry(entry: string): string | null {
    const wild = OriginRule.WILD.exec(entry);
    if (wild) return OriginRule.registrable(wild[1] ?? '').domain;
    return URL.canParse(entry) ? OriginRule.registrable(new URL(entry).hostname).domain : null;
  }

  /** 이 주소가 허용 출처 가운데 하나와 같은 등록 도메인인가 (같은 회사의 다른 하위 도메인: 출처 요청을 받는다, 2026-11-30) */
  static sameDomain(entries: readonly string[], urlOrOrigin: string): boolean {
    if (!URL.canParse(urlOrOrigin)) return false;
    const mine = OriginRule.registrable(new URL(urlOrOrigin).hostname);
    if (!mine.wild) return false;
    return entries.some((e) => OriginRule.domainOfEntry(e) === mine.domain);
  }

  /** 와일드카드 한 줄이 이 출처를 덮는가 (막힌 출처 가운데 AI가 적은 와일드카드에 맞는 것이 있는지) */
  static covers(entry: string, origin: string): boolean {
    return (
      entry === origin || (entry.startsWith('https://*.') && OriginRule.allows([entry], origin))
    );
  }
}
