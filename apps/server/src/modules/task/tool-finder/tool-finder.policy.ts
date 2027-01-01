import { RuleViolation } from '../../platform';
import { RegistryServer } from './registry-server.policy';

/** 찾은 서버 하나 (find_tool의 답 한 줄) */
export class FoundTool {
  constructor(
    readonly name: string,
    readonly title: string,
    readonly description: string,
    /** 원격 MCP 주소 (https). 없으면 로컬 실행용만 있다 */
    readonly url: string | null,
    readonly transport: string | null,
    /** 게시자: 확인된 도메인(com.example → example.com) · GitHub 계정 */
    readonly publisher: string,
    /** 공식: 게시자 도메인과 원격 주소가 모두 서비스 도메인 아래 */
    readonly official: boolean,
    /** 원격 주소에 실어야 하는 머리글 (키가 필요하다) */
    readonly headers: readonly string[],
    readonly why: string,
  ) {}
}

// 도구 찾기의 판단 (2026-11-24, find_tool): 공식 MCP 레지스트리의 답(믿지 않는 자료)에서 칸을 골라 후보로 만든다.
// 레지스트리는 이름공간을 확인한다: com.example 같은 도메인 이름공간은 DNS · HTTP로, io.github.<계정>은 GitHub 로그인으로.
// 그래서 "공식"은 에이전트가 준 서비스 도메인과 게시자 도메인이 같고(또는 그 아래), 원격 주소도 그 도메인 아래일 때만이다.
// 원격(streamable-http · sse, https) 주소가 없는 서버는 로컬 실행용이라 바로 붙이지 않는다 (남의 코드를 서버에서 돌리지 않는다)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class ToolFinder {
  static readonly SHOWN = 10;

  /** 에이전트가 준 서비스 도메인 (예: higgsfield.ai). 주소를 주면 호스트만, www.는 뗀다 */
  static domainOf(raw: string | null): string | null {
    if (raw === null || raw.trim() === '') return null;
    const host =
      raw
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .split(/[/?#:]/)[0] ?? '';
    const domain = host.replace(/^www\./, '');
    if (!RegistryServer.DOMAIN.test(domain))
      throw new RuleViolation('domain: 서비스의 도메인을 적어요 (예: example.com)');
    return domain;
  }

  /** 서버들 → 후보 (공식 → 원격 → 나머지 차례, SHOWN개까지) */
  static candidates(servers: readonly RegistryServer[], domain: string | null): FoundTool[] {
    const found = servers.map((server) => ToolFinder.one(server, domain));
    const rank = (t: FoundTool) => (t.official ? 0 : t.url ? 1 : 2);
    return found.sort((a, b) => rank(a) - rank(b)).slice(0, ToolFinder.SHOWN);
  }

  private static one(server: RegistryServer, domain: string | null): FoundTool {
    const { name, title, description, url, transport, publisher, headers } = server;
    const official = domain !== null && server.officialOf(domain);
    const why = ToolFinder.why(url, official, publisher, server.host, domain);
    return new FoundTool(
      name,
      title,
      description,
      url,
      transport,
      publisher,
      official,
      headers,
      why,
    );
  }

  private static why(
    url: string | null,
    official: boolean,
    publisher: string,
    host: string | null,
    domain: string | null,
  ): string {
    if (!url)
      return '원격 주소가 없는 로컬 실행용이라 바로 붙이지 않아요 (API 문서가 있으면 propose_api로 붙이세요)';
    if (official) return `공식: 게시자 도메인과 원격 주소가 모두 ${domain} 아래예요`;
    if (domain === null)
      return `서비스 도메인을 주지 않아 공식인지 보지 않았어요 (게시자 ${publisher}, 주소 ${host})`;
    return `제3자: 게시자 ${publisher}, 주소 ${host}가 ${domain}의 것이 아니에요. 관리자에게 그렇게 알리고 제안하세요`;
  }
}
