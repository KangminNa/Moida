type Message = { id?: number; method?: string; params?: Record<string, unknown> };

// 일의 컨텍스트를 Playwright의 기본 컨텍스트로 보이게 (2026-12-06 B5, docs/브라우저.md).
// 러너가 일마다 새 브라우저 컨텍스트를 만들고 허용 출처의 쿠키만 넣는다(BrowserHost.openJobTab). Playwright는 CDP로 붙을 때
// 모르는 컨텍스트의 탭을 기본 컨텍스트로 받는다. 기본 컨텍스트에 하는 명령은 browserContextId 없이 오므로, 관문이 그 일의
// 컨텍스트를 넣어 보낸다: 새 탭 · 쿠키 넣기 · 지우기 · 권한 · 내려받기가 로그인된 프로필이 아니라 일의 컨텍스트에서 일어난다.
// 일의 컨텍스트를 AI가 지우지 못한다 (탭을 남겨 승인 뒤 누르기 · 같이 하기가 이어지게, 치우기는 러너가 한다)
export class HomeContext {
  /** 컨텍스트를 받는 브라우저 명령 (빼면 기본 컨텍스트 = 로그인된 프로필에 일어난다) */
  static readonly SCOPED: ReadonlySet<string> = new Set([
    'Target.createTarget',
    'Storage.setCookies',
    'Storage.clearCookies',
    'Browser.grantPermissions',
    'Browser.resetPermissions',
    'Browser.setPermission',
    'Browser.setDownloadBehavior',
  ]);

  constructor(
    readonly id: string,
    /** 그 컨텍스트의 나가는 길 (SiteRoute). AI가 더 만드는 컨텍스트도 이리로만 나간다 */
    private readonly proxy: string | null = null,
  ) {}

  /** 새 컨텍스트 만들기: AI 쪽이 적은 프록시는 버리고 이 일의 것을 넣는다 */
  fenced(message: Message): string {
    const { proxyServer: _s, proxyBypassList: _b, ...rest } = message.params ?? {};
    const params = this.proxy
      ? { ...rest, proxyServer: this.proxy, proxyBypassList: '<-loopback>' }
      : rest;
    return JSON.stringify({ ...message, params });
  }

  /** 컨텍스트 없이 온 명령이면 일의 컨텍스트를 넣은 글 (아니면 그대로) */
  rewrite(raw: string, message: Message): string {
    const method = String(message.method ?? '');
    if (!HomeContext.SCOPED.has(method)) return raw;
    const params = message.params ?? {};
    if (params.browserContextId !== undefined) return raw;
    return JSON.stringify({ ...message, params: { ...params, browserContextId: this.id } });
  }

  /** AI가 일의 컨텍스트를 지우려 하는가 */
  disposes(message: Message): boolean {
    return (
      message.method === 'Target.disposeBrowserContext' &&
      message.params?.browserContextId === this.id
    );
  }
}
