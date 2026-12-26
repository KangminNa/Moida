import { PageLost, type PageWire } from '../page/page-wire';
import type { Hunt } from './api-learn';
import type { PageSpot, Ready } from './api-plan';
import { callInPage, huntInPage, type PageReply } from './in-page';
import type { Json, SiteCall } from './site-call';

// 사이트가 열린 탭 하나 (docs/허브.md 8o장): 오가는 요청을 듣고, 그 페이지 안에서 요청을 보낸다.
// 화면을 다루는 PageTab과 따로 붙는다 (탭 하나에 여럿이 붙을 수 있다)

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly at: number;
  body: string | null;
  status: number;
}

const WORLD = 'moida-site';
/** 페이지에서 답을 기다리는 시간. 연결의 한도(10초)보다 짧아야 한다 */
const CALL_MS = 8000;
const ANSWER_MAX = 2_000_000;
const CALLS_MAX = 400;
const LOGIN = /passw(or)?d|passwd|pwd|"pw"|(^|&)pw=/i;

export class SiteTab {
  private readonly sent = new Map<string, Sent>();
  private readonly reading = new Set<Promise<void>>();
  readonly calls: SiteCall[] = [];
  private quiet: () => void = () => {};

  private constructor(
    private readonly wire: PageWire,
    readonly id: string,
    private readonly session: string,
  ) {}

  /** 그 사이트가 열린 탭들의 id */
  static async at(wire: PageWire, site: string): Promise<string[]> {
    const out = await wire.send<{ targetInfos: { targetId: string; type: string; url: string }[] }>(
      'Target.getTargets',
    );
    return out.targetInfos
      .filter((t) => t.type === 'page' && URL.canParse(t.url) && new URL(t.url).host === site)
      .map((t) => t.targetId);
  }

  static async open(wire: PageWire, targetId: string): Promise<SiteTab> {
    const { sessionId } = await wire.send<{ sessionId: string }>('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    return new SiteTab(wire, targetId, sessionId);
  }

  /** 듣기 시작 */
  async listen(): Promise<void> {
    this.quiet = this.wire.listen(this.session, (method, params) => this.heard(method, params));
    await this.send('Network.enable', { maxPostDataSize: 65_536 });
  }

  /** 듣던 것을 마저 읽는다 */
  async settled(): Promise<void> {
    await Promise.all([...this.reading]);
  }

  async hunt(hunts: readonly Hunt[]): Promise<readonly (PageSpot | null)[]> {
    return (await this.run(huntInPage(hunts))) as (PageSpot | null)[];
  }

  call(ready: Ready, holes: readonly PageSpot[]): Promise<PageReply> {
    return this.run(callInPage(ready, holes, CALL_MS, ANSWER_MAX)) as Promise<PageReply>;
  }

  async host(): Promise<string> {
    return new URL((await this.top()).url).host;
  }

  async close(): Promise<void> {
    this.quiet();
    await this.wire.send('Target.detachFromTarget', { sessionId: this.session }).catch(() => null);
  }

  /** 페이지의 코드와 섞이지 않는 자리에서 돌린다 */
  private async run(expression: string): Promise<unknown> {
    const { executionContextId: contextId } = await this.send<{ executionContextId: number }>(
      'Page.createIsolatedWorld',
      { frameId: (await this.top()).id, worldName: WORLD },
    );
    const out = await this.send<{ result?: { value?: unknown }; exceptionDetails?: unknown }>(
      'Runtime.evaluate',
      { expression, contextId, awaitPromise: true, returnByValue: true },
    );
    if (out.exceptionDetails) throw new PageLost('페이지에서 요청을 보내지 못했어요');
    return out.result?.value;
  }

  private async top(): Promise<{ id: string; url: string }> {
    const { frameTree } = await this.send<{ frameTree: { frame: { id: string; url: string } } }>(
      'Page.getFrameTree',
    );
    return frameTree.frame;
  }

  private send<T = Readonly<Record<string, unknown>>>(
    method: string,
    params: Readonly<Record<string, unknown>> = {},
  ): Promise<T> {
    return this.wire.send<T>(method, params, this.session);
  }

  private heard(method: string, params: Readonly<Record<string, unknown>>): void {
    const id = String(params.requestId);
    if (method === 'Network.requestWillBeSent') this.asked(id, params);
    else if (method === 'Network.responseReceived') {
      const one = this.sent.get(id);
      if (one) one.status = Number((params.response as { status?: unknown }).status);
    } else if (method === 'Network.loadingFinished') {
      const one = this.sent.get(id);
      this.sent.delete(id);
      if (!one) return;
      const read = this.answered(id, one).finally(() => this.reading.delete(read));
      this.reading.add(read);
    } else if (method === 'Network.loadingFailed') this.sent.delete(id);
  }

  private asked(id: string, params: Readonly<Record<string, unknown>>): void {
    if (params.type !== 'XHR' && params.type !== 'Fetch') return;
    const r = params.request as {
      method: string;
      url: string;
      headers: Record<string, string>;
      postData?: string;
      hasPostData?: boolean;
    };
    if (!/^https?:/.test(r.url) || r.method === 'OPTIONS' || r.method === 'HEAD') return;
    const { method, url, headers } = r;
    this.sent.set(id, {
      method,
      url,
      headers,
      body: r.postData ?? null,
      at: Date.now(),
      status: 0,
    });
    if (r.hasPostData && r.postData === undefined) {
      const read = this.send<{ postData: string }>('Network.getRequestPostData', { requestId: id })
        .then((out) => {
          const one = this.sent.get(id);
          if (one) one.body = out.postData;
        })
        .catch(() => {})
        .finally(() => this.reading.delete(read));
      this.reading.add(read);
    }
  }

  private async answered(id: string, one: Sent): Promise<void> {
    // 로그인 요청은 듣지 않은 것으로 한다
    if (one.status < 200 || one.status > 299 || LOGIN.test(one.body ?? '')) return;
    if (this.calls.length >= CALLS_MAX) return;
    const got = await this.send<{ body: string; base64Encoded: boolean }>(
      'Network.getResponseBody',
      { requestId: id },
    ).catch(() => null);
    let answer: Json = null;
    if (got && got.body.length <= ANSWER_MAX) {
      const text = got.base64Encoded ? Buffer.from(got.body, 'base64').toString('utf8') : got.body;
      try {
        answer = JSON.parse(text) as Json;
      } catch {
        // JSON이 아닌 답
      }
    }
    const { method, url, headers, body, at } = one;
    this.calls.push({ method, url, headers, body, answer, at });
  }
}
