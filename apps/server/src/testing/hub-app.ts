import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import type { ApiClient } from './api-client';

// biome-ignore lint/suspicious/noExplicitAny: 서버가 보낸 메시지를 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

// 시험용 허브 앱 (H1): 허브 기기 토큰으로 /api/hub에 붙어 protocol.v1 메시지를 주고받는다.
// 받은 메시지는 쌓아 두고 next(type)이 차례로 꺼낸다
export class TestHub {
  private readonly inbox: Json[] = [];
  private readonly waiting: (() => void)[] = [];
  closeCode: number | null = null;

  private constructor(private readonly ws: WebSocket) {
    ws.on('message', (raw) => {
      this.inbox.push(JSON.parse(String(raw)) as Json);
      for (const wake of this.waiting.splice(0)) wake();
    });
    ws.on('close', (code) => {
      this.closeCode = code;
      for (const wake of this.waiting.splice(0)) wake();
    });
  }

  /** 허브 기기 토큰 (주인이 hub 프로필로 연결을 승인) */
  static device(api: ApiClient, owner: Parameters<ApiClient['connectDevice']>[0], name: string) {
    return api.connectDevice(owner, name, 'hub');
  }

  static connect(api: ApiClient, token: string): Promise<TestHub> {
    const url = `${api.baseUrl.replace(/^http/, 'ws')}/api/hub`;
    const ws = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } });
    return new Promise((done, fail) => {
      ws.once('open', () => done(new TestHub(ws)));
      ws.once('unexpected-response', (_req, res) =>
        fail(new Error(`업그레이드 ${res.statusCode}`)),
      );
      ws.once('error', fail);
    });
  }

  /** 붙고 hello까지 (welcome · grants를 받는다) */
  static async ready(api: ApiClient, token: string, hello: Json = {}): Promise<TestHub> {
    const hub = await TestHub.connect(api, token);
    hub.send('hello', {
      name: '시험 노트북',
      os: 'macos',
      arch: 'arm64',
      appVersion: '0.1.0',
      hands: ['browser', 'files', 'shell', 'desktop'],
      l2: { ready: true, model: 'claude-haiku' },
      ...hello,
    });
    await hub.next('welcome');
    await hub.next('grants');
    return hub;
  }

  send(type: string, data: Json): void {
    this.ws.send(JSON.stringify({ type, id: randomUUID(), ts: new Date().toISOString(), data }));
  }

  /** 이 종류의 다음 메시지 (앞의 다른 종류는 건너뛰지 않고 남겨 둔다) */
  async next(type: string, ms = 5000): Promise<Json> {
    const until = Date.now() + ms;
    for (;;) {
      const at = this.inbox.findIndex((m) => m.type === type);
      if (at >= 0) return this.inbox.splice(at, 1)[0] as Json;
      if (this.closeCode !== null) throw new Error(`연결이 닫혔다 (${this.closeCode})`);
      const left = until - Date.now();
      if (left <= 0) throw new Error(`${type}를 받지 못했다: ${JSON.stringify(this.inbox)}`);
      await new Promise<void>((wake) => {
        const timer = setTimeout(wake, left);
        this.waiting.push(() => {
          clearTimeout(timer);
          wake();
        });
      });
    }
  }

  /** 닫힐 때까지 */
  async closed(ms = 5000): Promise<number> {
    const until = Date.now() + ms;
    while (this.closeCode === null && Date.now() < until)
      await new Promise((wake) => setTimeout(wake, 20));
    return this.closeCode ?? -1;
  }

  close(): void {
    this.ws.close();
  }
}
