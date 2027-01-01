import { PageTab } from '../page/page-tab';
import type { PageWire } from '../page/page-wire';
import { WalkRule } from './walk-rule';

// 메뉴를 알아보는 탭에서 나가는 요청을 하나씩 보고 바꾸는 것은 막는다 (docs/허브.md 8n-9장). 잘못 눌러도 사이트에 남는 것이 없게.
// 사람이 그 주소를 여는 것과 같은 첫 화면의 요청만 그대로 둔다. 무엇을 보내려 했는지는 읽지 않는다

type Json = Readonly<Record<string, unknown>>;

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** 주소의 말을 보는 요청. 그림 · 글꼴 · 코드는 이름만 비슷할 수 있다 */
const ASKS = new Set(['Document', 'XHR', 'Fetch', 'Ping', 'Other']);

/** 가로챌 수 없는 길(소켓 · 새 창)을 닫고, 새 창으로 열 화면은 이 탭에서 연다. 이 탭에서만 */
const SEAL = `(() => {
  const w = window;
  class Quiet extends EventTarget { constructor() { super(); this.readyState = 0; this.bufferedAmount = 0; } send() {} close() {} }
  Object.assign(Quiet, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  w.WebSocket = Quiet;
  for (const k of ['WebTransport', 'SharedWorker', 'RTCPeerConnection', 'webkitRTCPeerConnection']) try { delete w[k]; } catch {}
  try { delete w.Navigator.prototype.serviceWorker; } catch {}
  w.print = () => {};
  w.open = (url) => { if (url) w.location.href = url; return w; };
  const here = (a) => {
    const t = (a.getAttribute('target') || a.ownerDocument.querySelector('base[target]')?.target || '').toLowerCase();
    if (t && !['_self', '_top', '_parent'].includes(t) && !w.parent.frames[t]) a.setAttribute('target', '_self');
  };
  w.addEventListener('click', (e) => { const a = e.composedPath().find((x) => x.matches && x.matches('a,area')); if (a) here(a); }, true);
  w.addEventListener('submit', (e) => here(e.target), true);
  for (const [of, name] of [[w.HTMLElement, 'click'], [w.HTMLFormElement, 'submit']]) {
    const was = of.prototype[name];
    of.prototype[name] = function () { if (this.matches('a,area,form')) here(this); return was.call(this); };
  }
})()`;
/** 떠난 화면의 요청이 다 오기를 기다리는 시간 (ms) */
const LEFT_MS = 120;
const SEAL_WORKER = 'self.WebSocket = undefined; self.WebTransport = undefined;';

export class WalkGuard {
  /** 막은 바꾸는 요청의 수 */
  held = 0;
  /** 마지막 요청이 나간 때 */
  last = 0;
  /** 주소를 여는 중: 사람이 여는 것과 같다 */
  private opening = false;
  private closed = false;

  constructor(
    private readonly wire: PageWire,
    private readonly tab: PageTab,
    private readonly site: (url: string) => boolean,
    private readonly now: () => number,
    private readonly wait: (ms: number) => Promise<unknown>,
  ) {}

  /** 아무 주소도 열기 전에 */
  async start(): Promise<void> {
    this.tab.guard = (method, params) => this.heard(method, params, null);
    await this.tab.send('Page.setDownloadBehavior', { behavior: 'deny' });
    await this.arm(null, true);
  }

  /** 주소를 연다. 앞 화면이 떠나며 보내는 것은 막힌 채로 둔다 */
  async open(url: string): Promise<void> {
    await this.leave();
    this.opening = true;
    await this.tab.send('Page.navigate', { url });
  }

  /** 여기부터는 이 일이 누른 것이다 */
  shut(): void {
    this.opening = false;
  }

  async leave(): Promise<void> {
    this.opening = false;
    await this.tab.send('Page.navigate', { url: 'about:blank' });
    // 앞 화면이 떠나며 보낸 것까지 막는다. 탭을 먼저 닫으면 붙잡아 둔 요청이 그대로 나간다
    await this.wait(LEFT_MS);
  }

  /** 그래도 새 창이 열렸으면 바로 닫는다 */
  async sweep(): Promise<void> {
    for (const { targetId, openerId } of await PageTab.targets(this.wire))
      if (openerId === this.tab.id) await this.wire.send('Target.closeTarget', { targetId });
  }

  async end(): Promise<void> {
    await this.leave().catch(() => null);
    this.closed = true;
    await this.tab.shut();
  }

  private send(session: string | null, method: string, params: Json = {}): Promise<Json> {
    return session ? this.wire.send(method, params, session) : this.tab.send(method, params);
  }

  /** page: 탭이나 틀. 일꾼(worker)의 요청은 그 탭이 막는다 */
  private async arm(session: string | null, page: boolean): Promise<void> {
    if (page) {
      await this.send(session, 'Fetch.enable', { patterns: [{ urlPattern: '*' }] });
      await this.send(session, 'Page.enable');
      await this.send(session, 'Page.addScriptToEvaluateOnNewDocument', { source: SEAL });
      await this.send(session, 'Network.enable');
      await this.send(session, 'Network.setBypassServiceWorker', { bypass: true });
    } else await this.send(session, 'Runtime.evaluate', { expression: SEAL_WORKER });
    await this.send(session, 'Target.setAutoAttach', {
      ...{ autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
    });
  }

  private heard(method: string, params: Json, session: string | null): void {
    if (method === 'Fetch.requestPaused') this.judge(params, session);
    if (method !== 'Target.attachedToTarget' || params.waitingForDebugger !== true) return;
    const child = String(params.sessionId);
    const { type } = params.targetInfo as { type: string };
    this.wire.listen(child, (m, p) => this.heard(m, p, child));
    // 막을 준비를 못 했으면 멈춘 채로 둔다
    void this.arm(child, type === 'iframe')
      .then(() => this.send(child, 'Runtime.runIfWaitingForDebugger'))
      .catch(() => {});
  }

  private judge(p: Json, session: string | null): void {
    const { requestId } = p;
    const { method, url } = p.request as { method: string; url: string };
    this.last = this.now();
    const ok = this.allows(method, url, String(p.resourceType), p.frameId === this.tab.id);
    const answer = ok
      ? this.send(session, 'Fetch.continueRequest', { requestId })
      : this.send(session, 'Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
    answer.catch(() => {});
  }

  private allows(method: string, url: string, type: string, top: boolean): boolean {
    if (this.closed) return false;
    if (type === 'Document' && top && /^https?:/.test(url) && !this.site(url)) return false;
    if (this.opening && type !== 'Ping') return true;
    const reads = READS.has(method) && !(ASKS.has(type) && WalkRule.changes(url));
    // 떠나며 보내는 기록(Ping)은 누른 것과 상관없다
    if (!reads && type !== 'Ping' && this.site(url)) this.held += 1;
    return reads;
  }
}
