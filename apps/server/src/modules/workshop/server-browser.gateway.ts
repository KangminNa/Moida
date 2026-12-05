import { lookup } from 'node:dns/promises';
import { BaseGateway, ExternalFailure } from '../platform';

/** CDP 명령 하나 (세션이 있으면 그 탭에) */
export type Send = (
  method: string,
  params?: Record<string, unknown>,
  sessionId?: string,
) => Promise<Record<string, unknown>>;

// 서버 브라우저의 조종 중계(browser 망의 9223, docker-compose.browser.yml)에 CDP로 붙는 길 (docs/브라우저.md 3장).
// Moda의 Penpot 로그인 · 디자인 탭(W3f)과 카드뉴스 찍기(W4b)가 함께 쓴다. AI 없이 서버가 CDP로만 한다.
// Chrome은 Host가 이름이면 거절해 IP로 푼다
export abstract class ServerBrowserGateway extends BaseGateway {
  protected readonly name = '서버 브라우저';

  constructor(
    /** 조종 중계의 이름 (compose 서비스 이름). 시험은 쓰지 않는다 */
    private readonly host = 'browser',
    private readonly port = 9223,
  ) {
    super();
  }

  /** 서버 브라우저가 이 서버와 같은 망에서 켜져 있는가 */
  async reachable(): Promise<boolean> {
    try {
      const res = await fetch(`http://${await this.base()}/json/version`, {
        signal: AbortSignal.timeout(3_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** 브라우저 전체에 CDP로 붙어 use를 돌리고 닫는다 (탭은 flatten 세션으로) */
  protected async browser<T>(signal: AbortSignal, use: (send: Send) => Promise<T>): Promise<T> {
    const base = await this.base();
    const version = (await (await fetch(`http://${base}/json/version`, { signal })).json()) as {
      webSocketDebuggerUrl?: unknown;
    };
    const path = new URL(String(version.webSocketDebuggerUrl ?? '')).pathname;
    if (!path.startsWith('/devtools/browser/'))
      throw new ExternalFailure('서버 브라우저의 조종 주소를 받지 못했어요');
    const socket = new WebSocket(`ws://${base}${path}`);
    const waiting = new Map<
      number,
      { ok: (v: Record<string, unknown>) => void; no: (e: Error) => void }
    >();
    let next = 0;
    const failAll = (e: Error) => {
      for (const w of waiting.values()) w.no(e);
      waiting.clear();
    };
    socket.onmessage = (m) => {
      const msg = JSON.parse(String(m.data)) as {
        id?: number;
        result?: Record<string, unknown>;
        error?: { message?: string };
      };
      const w = msg.id === undefined ? undefined : waiting.get(msg.id);
      if (!w || msg.id === undefined) return;
      waiting.delete(msg.id);
      if (msg.error) w.no(new ExternalFailure(`서버 브라우저: ${msg.error.message ?? '실패'}`));
      else w.ok(msg.result ?? {});
    };
    socket.onclose = () => failAll(new ExternalFailure('서버 브라우저 연결이 끊겼어요'));
    signal.addEventListener('abort', () => socket.close());
    await new Promise<void>((ok, no) => {
      socket.onopen = () => ok();
      socket.onerror = () => no(new ExternalFailure('서버 브라우저에 붙지 못했어요'));
    });
    const send: Send = (method, params = {}, sessionId) =>
      new Promise((ok, no) => {
        next += 1;
        waiting.set(next, { ok, no });
        socket.send(
          JSON.stringify({ id: next, method, params, ...(sessionId ? { sessionId } : {}) }),
        );
      });
    try {
      return await use(send);
    } finally {
      socket.close();
    }
  }

  /** 중계의 주소. Chrome의 Host 검사를 지나려고 이름을 IP로 푼다 */
  private async base(): Promise<string> {
    try {
      const { address } = await lookup(this.host, { family: 4 });
      return `${address}:${this.port}`;
    } catch {
      throw new ExternalFailure('서버 브라우저가 꺼져 있거나 이 서버와 같은 망에 없어요');
    }
  }
}
