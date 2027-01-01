type Raw = Record<string, unknown>;

/** 게시자. 도메인 이름공간은 레지스트리가 DNS · HTTP로 확인한 것이고 GitHub 계정은 도메인이 없다 */
interface Publisher {
  readonly label: string;
  readonly domain: string | null;
}

// 공식 MCP 레지스트리의 서버 하나 (믿지 않는 자료에서 칸을 골라 줄인 것). 찾기와 사본이 같은 모양을 쓴다
export class RegistryServer {
  static readonly DOMAIN = /^(?=.{3,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/;
  private static readonly TRANSPORTS = ['streamable-http', 'sse'];
  private static readonly META = 'io.modelcontextprotocol.registry/official';

  constructor(
    readonly name: string,
    readonly title: string,
    readonly description: string,
    /** 원격 MCP 주소 (https). 없으면 로컬 실행용만 있다 */
    readonly url: string | null,
    readonly transport: string | null,
    /** 원격 주소에 실어야 하는 머리글 (키가 필요하다) */
    readonly headers: readonly string[],
    readonly publisher: string,
    readonly domain: string | null,
    /** 내리거나(deprecated · deleted) 최신이 아닌 것은 아니다 */
    readonly active: boolean = true,
  ) {}

  /** 레지스트리의 답 한 쪽 → 서버들과 다음 쪽 */
  static page(body: unknown): { servers: RegistryServer[]; next: string | null } {
    const { servers, metadata } = (body ?? {}) as { servers?: unknown; metadata?: unknown };
    const next = (metadata as Raw | null | undefined)?.nextCursor;
    return {
      servers: (Array.isArray(servers) ? servers : []).flatMap(
        (item) => RegistryServer.read(item) ?? [],
      ),
      next: typeof next === 'string' && next !== '' ? next : null,
    };
  }

  private static read(item: unknown): RegistryServer | null {
    const entry = item as Raw | null;
    const server = (entry?.server ?? entry) as Raw | null;
    if (!server || typeof server.name !== 'string' || server.name === '') return null;
    const name = server.name.slice(0, 200);
    const publisher = RegistryServer.publisherOf(name);
    const remote = RegistryServer.remoteOf(server.remotes);
    const headers = (Array.isArray(remote?.headers) ? (remote.headers as Raw[]) : [])
      .filter((h) => h?.isRequired === true || h?.isSecret === true)
      .map((h) => String(h.name ?? '').slice(0, 40))
      .filter((h) => h !== '');
    const meta = ((entry?._meta as Raw | undefined)?.[RegistryServer.META] ?? {}) as Raw;
    return new RegistryServer(
      name,
      RegistryServer.line(server.title ?? name, 100) || name,
      RegistryServer.line(server.description, 300),
      remote ? String(remote.url) : null,
      remote ? String(remote.type) : null,
      headers,
      publisher.label,
      publisher.domain,
      (meta.status ?? 'active') === 'active' && meta.isLatest !== false,
    );
  }

  /** 바로 붙일 수 있는 원격 주소: https이고 채워 넣을 칸({tenant})이 없는 것 */
  private static remoteOf(remotes: unknown): Raw | undefined {
    return (Array.isArray(remotes) ? (remotes as Raw[]) : []).find((r) => {
      const url = String(r?.url ?? '');
      return (
        RegistryServer.TRANSPORTS.includes(String(r?.type)) &&
        url.startsWith('https://') &&
        url.length <= 500 &&
        !/[{}]/.test(url) &&
        URL.canParse(url)
      );
    });
  }

  private static line(value: unknown, max: number): string {
    return String(value ?? '')
      .replace(/[\s\p{Cc}]+/gu, ' ')
      .trim()
      .slice(0, max);
  }

  /** 이름공간 → 게시자. io.github.<계정>은 GitHub 계정, 나머지는 거꾸로 적은 도메인 */
  private static publisherOf(name: string): Publisher {
    const space = name.split('/')[0] ?? '';
    const github = /^io\.github\.([A-Za-z0-9-]+)$/.exec(space);
    if (github) return { label: `GitHub ${github[1]}`, domain: null };
    const domain = space.split('.').reverse().join('.').toLowerCase();
    return RegistryServer.DOMAIN.test(domain)
      ? { label: domain, domain }
      : { label: space, domain: null };
  }

  get host(): string | null {
    return this.url ? new URL(this.url).hostname : null;
  }

  /** 공식: 게시자 도메인과 원격 주소가 모두 이 도메인이거나 그 아래 */
  officialOf(domain: string): boolean {
    return RegistryServer.under(this.domain, domain) && RegistryServer.under(this.host, domain);
  }

  static under(name: string | null, domain: string): boolean {
    return name !== null && (name === domain || name.endsWith(`.${domain}`));
  }
}
