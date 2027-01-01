import type { RegistryServer } from '../tool-finder/registry-server.policy';
import { ServiceAsk } from './service-ask.policy';

/** 사본에서 찾은 것을 그 회사의 것 하나와 남이 만든 것들로 가른 것 */
export class ServiceMatch {
  static readonly SHOWN = 10;

  private constructor(
    readonly official: RegistryServer | null,
    readonly others: readonly RegistryServer[],
    /** 그 서비스의 도메인을 알고 골랐다. 이름만 같으면 다른 회사일 수 있어 공식이라고 하지 않는다 */
    readonly sure: boolean,
  ) {}

  /**
   * 공식: 게시자 도메인과 MCP 주소가 모두 그 서비스의 도메인일 때만.
   * 도메인을 모르는 이름이면 게시자 도메인의 이름이 넣은 이름과 같고 그런 도메인이 하나뿐일 때 위에 올리되 확인받는다
   */
  static of(ask: ServiceAsk, servers: readonly RegistryServer[]): ServiceMatch {
    const domains = ask.domains.length > 0 ? ask.domains : ServiceMatch.named(ask, servers);
    const theirs = servers.filter((s) => domains.some((d) => s.officialOf(d)));
    const official = theirs.toSorted((a, b) => ServiceMatch.rank(a) - ServiceMatch.rank(b))[0];
    const plain = ask.words.map(ServiceAsk.plain);
    const titled = (s: RegistryServer) =>
      plain.every((w) => ServiceAsk.plain(`${s.title} ${s.name}`).includes(w));
    return new ServiceMatch(
      official ?? null,
      servers.filter((s) => !theirs.includes(s) && titled(s)).slice(0, ServiceMatch.SHOWN),
      ask.domains.length > 0,
    );
  }

  private static named(ask: ServiceAsk, servers: readonly RegistryServer[]): readonly string[] {
    const name = ServiceAsk.plain(ask.text);
    const roots = new Set(
      servers
        .filter((s) => s.domain !== null && !ServiceAsk.shared(s.domain))
        .map((s) => ServiceAsk.rootOf(s.domain ?? ''))
        .filter((root) => ServiceAsk.plain(root.split('.')[0] ?? '') === name),
    );
    return roots.size === 1 ? [...roots] : [];
  }

  /** 같은 회사의 것이 여럿이면: 새 방식(streamable-http) → 이름이 짧은 것 */
  private static rank(s: RegistryServer): number {
    return (s.transport === 'sse' ? 1000 : 0) + s.name.length;
  }
}
