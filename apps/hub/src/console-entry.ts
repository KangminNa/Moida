// 앱에서 웹 콘솔을 바로 열기 (2026-12-18, docs/허브.md 5f장).
// 허브 기기 토큰으로 60초짜리 1회용 입장권을 받아 GET <서버>/api/auth/enter?ticket=…&return=/admin?pc=<허브>
// 주소를 만든다. 앱 창이 그 주소를 열면 서버가 로그인 쿠키를 심고 작업 화면의 "이 컴퓨터"로 보낸다.
// 입장권을 받지 못하면(옛 서버 · 연결 끊김 · 한도) 그냥 콘솔 주소를 연다: 로그인 화면이 대신 묻는다

export class ConsoleEntry {
  constructor(
    private readonly server: () => string | null,
    private readonly token: () => Promise<string>,
    private readonly hubId: () => string | null,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  /** 열 주소. 서버를 모르면 null. chatId면 그 세션의 탭까지 (V2) */
  async url(chatId: string | null = null): Promise<string | null> {
    const server = this.server();
    if (!server) return null;
    const base = server.replace(/\/+$/, '');
    const hubId = this.hubId();
    const query = new URLSearchParams({
      ...(hubId ? { pc: hubId } : {}),
      ...(chatId ? { open: chatId, at: chatId } : {}),
    }).toString();
    const back = query ? `/admin?${query}` : '/admin';
    try {
      const res = await this.fetcher(`${base}/api/auth/enter-tickets`, {
        method: 'POST',
        headers: { authorization: `Bearer ${await this.token()}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return `${base}${back}`;
      const body = (await res.json()) as { ticket?: unknown };
      if (typeof body.ticket !== 'string' || !body.ticket) return `${base}${back}`;
      return `${base}/api/auth/enter?ticket=${encodeURIComponent(body.ticket)}&return=${encodeURIComponent(back)}`;
    } catch {
      return `${base}${back}`;
    }
  }
}
