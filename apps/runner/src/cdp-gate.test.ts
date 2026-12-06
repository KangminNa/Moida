import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { pause } from './backoff';
import { BrowserHost } from './browser-host';
import { CdpFilter, GateScope } from './cdp-filter';
import { CdpGate } from './cdp-gate';
import { IntegrationExec } from './integration-exec';
import { TestChromium } from './testing/test-chromium';

// 일 전용 CDP 관문 (2026-11-30, 브라우저 설계 3번 A단계). 실제 Chromium + 러너의 playwright-core로 본다:
// 다른 탭이 많거나 · 대화상자가 열렸거나 · 멈춰 있어도 관문으로는 빨리 붙고, 그 일의 탭과 그 탭이 연 탭만 보인다.

type Page = {
  url(): string;
  goto(url: string): Promise<unknown>;
  evaluate<T>(fn: string): Promise<T>;
  click(selector: string): Promise<void>;
  waitForLoadState(): Promise<void>;
};
type Context = {
  pages(): Page[];
  newPage(): Promise<Page>;
  clearCookies(): Promise<void>;
  waitForEvent(name: 'page', o: { timeout: number }): Promise<Page>;
};
type Browser = {
  contexts(): Context[];
  isConnected(): boolean;
  close(): Promise<void>;
  on(name: 'disconnected', fn: () => void): void;
};
const playwright = () =>
  createRequire(__filename)(IntegrationExec.playwrightCore()) as {
    chromium: { connectOverCDP(url: string, o?: { timeout?: number }): Promise<Browser> };
  };

describe('CDP 관문 거르기 (메시지만)', () => {
  test('허락 밖 탭에 붙는 명령 · 막는 명령은 Chromium에 보내지 않고 오류로 답한다', () => {
    const filter = new CdpFilter(new GateScope(['A']));
    const attach = filter.fromClient(
      JSON.stringify({ id: 1, method: 'Target.attachToTarget', params: { targetId: 'B' } }),
    );
    assert.equal(attach.up.length, 0);
    assert.match(attach.down[0] ?? '', /관문이 막았어요/);
    const close = filter.fromClient(JSON.stringify({ id: 2, method: 'Browser.close' }));
    assert.equal(close.up.length, 0);
    const own = filter.fromClient(
      JSON.stringify({ id: 3, method: 'Target.attachToTarget', params: { targetId: 'A' } }),
    );
    assert.equal(own.up.length, 1);
    const stranger = filter.fromClient(
      JSON.stringify({ id: 4, method: 'Runtime.evaluate', sessionId: 'S-B' }),
    );
    assert.equal(stranger.up.length, 0, '모르는 세션으로는 보내지 않는다');
  });

  test('쿠키 · 저장소를 통째로 읽는 명령은 브라우저 · 이 일의 탭 어디서도 막는다 (Moida 2 S3)', () => {
    const filter = new CdpFilter(new GateScope(['A']));
    const attach = filter.fromClient(
      JSON.stringify({
        id: 1,
        method: 'Target.attachToTarget',
        params: { targetId: 'A', flatten: true },
      }),
    );
    assert.equal(attach.up.length, 1);
    filter.fromUpstream(JSON.stringify({ id: 1, result: { sessionId: 'S-A' } }));
    for (const [id, method, sessionId] of [
      [2, 'Storage.getCookies', undefined],
      [3, 'Network.getAllCookies', undefined],
      [4, 'Network.getCookies', 'S-A'],
      [5, 'DOMStorage.getDOMStorageItems', 'S-A'],
    ] as const) {
      const relay = filter.fromClient(JSON.stringify({ id, method, sessionId }));
      assert.equal(relay.up.length, 0, method);
      assert.match(relay.down[0] ?? '', /쿠키 · 저장소를 통째로 읽지 않아요/);
    }
    const ok = filter.fromClient(
      JSON.stringify({ id: 6, method: 'Runtime.evaluate', sessionId: 'S-A' }),
    );
    assert.equal(ok.up.length, 1, '이 일의 탭의 다른 명령은 그대로');
  });

  test('허락 밖 탭이 저절로 붙으면 풀어 주고 떼며, 만들기를 기다리는 중이면 잡았다가 답보다 먼저 내려 보낸다', () => {
    const filter = new CdpFilter(new GateScope(['A']));
    const other = filter.fromUpstream(
      JSON.stringify({
        method: 'Target.attachedToTarget',
        params: {
          sessionId: 'S-X',
          targetInfo: { targetId: 'X', type: 'page' },
          waitingForDebugger: true,
        },
      }),
    );
    assert.equal(other.down.length, 0);
    assert.deepEqual(
      other.up.map((t) => JSON.parse(t).method),
      ['Runtime.runIfWaitingForDebugger', 'Target.detachFromTarget'],
    );
    filter.fromClient(JSON.stringify({ id: 7, method: 'Target.createTarget', params: {} }));
    const early = JSON.stringify({
      method: 'Target.attachedToTarget',
      params: {
        sessionId: 'S-N',
        targetInfo: { targetId: 'N', type: 'page' },
        waitingForDebugger: true,
      },
    });
    assert.equal(filter.fromUpstream(early).down.length, 0, '답이 오기 전에는 잡아 둔다');
    const reply = filter.fromUpstream(JSON.stringify({ id: 7, result: { targetId: 'N' } }));
    assert.deepEqual(reply.down, [early, JSON.stringify({ id: 7, result: { targetId: 'N' } })]);
    const opened = filter.fromUpstream(
      JSON.stringify({
        method: 'Target.attachedToTarget',
        params: { sessionId: 'S-P', targetInfo: { targetId: 'P', type: 'page', openerId: 'N' } },
      }),
    );
    assert.equal(opened.down.length, 1, '허락한 탭이 연 탭은 보인다');
  });
});

describe('CDP 관문 (실제 Chromium)', { skip: TestChromium.skip }, () => {
  let chromium: TestChromium;
  let host: BrowserHost;
  let site: Server;
  let base: string;

  const pageIds = async () => [...(await host.pages())];

  before(async () => {
    site = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (req.url === '/alert') return res.end('<script>alert("멈춤")</script>');
      if (req.url === '/spin')
        return res.end('<script>setTimeout(() => { for (;;) {} }, 50)</script>');
      res.end(
        `<title>${req.url}</title><a id="blank" href="/b" target="_blank">b</a><a id="noopener" href="/n" target="_blank" rel="noopener">n</a>`,
      );
    });
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    chromium = await TestChromium.start();
    host = new BrowserHost(chromium.endpoint);
    // 다른 탭 30개 + 대화상자가 열린 탭 + 무한 반복으로 멈춘 탭 (운영에서 쌓인 탭)
    for (let i = 0; i < 30; i++) await host.openTab(`${base}/other-${i}`);
    await host.openTab(`${base}/alert`);
    await host.openTab(`${base}/spin`);
    await pause(1_500);
  });

  after(async () => {
    host.close();
    await chromium.stop();
    site.closeAllConnections();
    site.close();
  });

  test('다른 탭이 많고 · 대화상자 · 멈춘 탭이 있어도 3초 안에 붙고, 이 일의 탭만 보인다', async () => {
    const mine = await host.openTab(`${base}/mine`);
    const gate = await CdpGate.open(host, [mine]);
    try {
      const started = Date.now();
      const browser = await playwright().chromium.connectOverCDP(gate.url, { timeout: 10_000 });
      const took = Date.now() - started;
      assert.ok(took < 3_000, `붙는 데 ${took}ms`);
      const pages = browser.contexts()[0]?.pages() ?? [];
      assert.deepEqual(
        pages.map((p) => p.url()),
        [`${base}/mine`],
      );
      const listed = (await (await fetch(`${gate.url}/json/list`)).json()) as { id: string }[];
      assert.deepEqual(
        listed.map((t) => t.id),
        [mine],
      );
      await browser.close();
    } finally {
      await gate.close();
    }
  });

  test('이 일의 탭이 연 탭(window.open · target=_blank · rel=noopener)은 따라가고, 밖에서 연 탭은 보이지도 멈추지도 않는다', async () => {
    const mine = await host.openTab(`${base}/start`);
    const gate = await CdpGate.open(host, [mine]);
    try {
      const browser = await playwright().chromium.connectOverCDP(gate.url, { timeout: 10_000 });
      const context = browser.contexts()[0] as Context;
      const page = context.pages()[0] as Page;
      const popup = context.waitForEvent('page', { timeout: 5_000 });
      await page.evaluate(`window.open('${base}/popup')`);
      assert.equal(new URL((await popup).url() || `${base}/popup`).pathname, '/popup');
      const blank = context.waitForEvent('page', { timeout: 5_000 });
      await page.click('#blank');
      await (await blank).waitForLoadState();
      const noopener = context.waitForEvent('page', { timeout: 5_000 });
      await page.click('#noopener');
      const opened = await noopener;
      await opened.waitForLoadState();
      assert.equal(new URL(opened.url()).pathname, '/n', 'rel=noopener로 연 탭도 따라간다');
      // 사람이 콘솔에서 연 탭: 관문으로는 보이지 않고, 멈춰 서지도 않는다 (끝까지 뜬다)
      const human = await host.openTab(`${base}/human`);
      await pause(1_000);
      assert.ok(
        !context.pages().some((p) => p.url().endsWith('/human')),
        '밖에서 연 탭은 안 보인다',
      );
      const loaded = (await host.list()).find((t) => t.id === human);
      assert.equal(loaded?.url, `${base}/human`, '밖에서 연 탭은 끝까지 뜬다');
      // Playwright가 만든 새 탭은 보인다 (createTarget의 답보다 붙기가 먼저 와도)
      const made = await context.newPage();
      await made.goto(`${base}/made`);
      assert.equal(new URL(made.url()).pathname, '/made');
      assert.equal(gate.tabs().length, 5);
      await browser.close();
    } finally {
      await gate.close();
    }
  });

  test('허락 밖 탭에는 붙지 못하고, 관문을 닫으면 연결이 끊긴다', async () => {
    const mine = await host.openTab(`${base}/mine2`);
    const others = (await pageIds()).filter((id) => id !== mine);
    const gate = await CdpGate.open(host, [mine]);
    const { webSocketDebuggerUrl } = (await (await fetch(`${gate.url}/json/version`)).json()) as {
      webSocketDebuggerUrl: string;
    };
    const socket = new WebSocket(webSocketDebuggerUrl);
    await new Promise((done) => socket.addEventListener('open', done, { once: true }));
    const replies = new Map<number, Record<string, unknown>>();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number };
      if (typeof message.id === 'number') replies.set(message.id, message);
    });
    const ask = async (id: number, method: string, params: object = {}) => {
      socket.send(JSON.stringify({ id, method, params }));
      for (let i = 0; i < 50 && !replies.has(id); i++) await pause(50);
      return replies.get(id) as { result?: Record<string, unknown>; error?: { message: string } };
    };
    const targets = await ask(1, 'Target.getTargets');
    const infos = (targets.result?.targetInfos ?? []) as { targetId: string }[];
    const seen = infos.map((t) => t.targetId);
    assert.deepEqual(seen, [mine]);
    const refused = await ask(2, 'Target.attachToTarget', { targetId: others[0], flatten: true });
    assert.match(refused.error?.message ?? '', /관문이 막았어요/);
    const closedBrowser = await ask(3, 'Browser.close');
    assert.ok(closedBrowser.error, '브라우저를 끄지 못한다');
    const ended = new Promise((done) => socket.addEventListener('close', done, { once: true }));
    await gate.close();
    await ended;
    assert.ok((await pageIds()).length > 30, '브라우저는 그대로다');
  });

  test('/json/new로 연 탭은 허락되고, 탭 단위 연결로 이야기하되 탭 다루기 명령은 막는다', async () => {
    const gate = await CdpGate.open(host, [await host.openTab('about:blank')]);
    try {
      const made = (await (
        await fetch(`${gate.url}/json/new?${base}/via-new`, { method: 'PUT' })
      ).json()) as { id: string; webSocketDebuggerUrl: string };
      assert.ok(gate.tabs().includes(made.id));
      assert.ok(made.webSocketDebuggerUrl.startsWith(gate.url.replace('http', 'ws')));
      const socket = new WebSocket(made.webSocketDebuggerUrl);
      await new Promise((done) => socket.addEventListener('open', done, { once: true }));
      const replies = new Map<
        number,
        { result?: { result?: { value?: unknown } }; error?: unknown }
      >();
      socket.addEventListener('message', (event) => {
        const message = JSON.parse(String(event.data)) as {
          id?: number;
          result?: { result?: { value?: unknown } };
          error?: unknown;
        };
        if (typeof message.id === 'number') replies.set(message.id, message);
      });
      const ask = async (id: number, method: string, params: object = {}) => {
        socket.send(JSON.stringify({ id, method, params }));
        for (let i = 0; i < 50 && !replies.has(id); i++) await pause(50);
        return replies.get(id);
      };
      for (let i = 0; i < 20; i++) {
        const ready = await ask(100 + i, 'Runtime.evaluate', {
          expression: 'document.readyState',
          returnByValue: true,
        });
        if (ready?.result?.result?.value === 'complete') break;
        await pause(100);
      }
      const href = await ask(1, 'Runtime.evaluate', {
        expression: 'location.href',
        returnByValue: true,
      });
      assert.equal(href?.result?.result?.value, `${base}/via-new`);
      const create = await ask(2, 'Target.createTarget', { url: 'about:blank' });
      assert.ok(create?.error, '탭 연결로 새 탭을 만들지 못한다');
      socket.close();
      const others = (await pageIds()).filter((id) => !gate.tabs().includes(id));
      const port = new URL(gate.url).port;
      const stranger = new WebSocket(`ws://127.0.0.1:${port}/devtools/page/${others[0]}`);
      const failed = await new Promise((done) => {
        stranger.addEventListener('open', () => done(false), { once: true });
        stranger.addEventListener('error', () => done(true), { once: true });
      });
      assert.equal(failed, true, '허락 밖 탭에는 탭 단위로도 붙지 못한다');
    } finally {
      await gate.close();
    }
  });

  test('일의 관문은 새 컨텍스트에 허용 출처의 쿠키만 넣고, AI의 새 탭 · 쿠키 지우기는 그 컨텍스트에서 일어난다 (B5)', async () => {
    const cookie = (name: string, domain: string) => ({
      name,
      value: `v-${name}`,
      domain,
      path: '/',
    });
    await host.send('Storage.setCookies', {
      cookies: [cookie('mine', '127.0.0.1'), cookie('other', 'other.example')],
    });
    const gate = await CdpGate.forJob(host, [base]);
    assert.ok(gate, '관문이 열린다');
    const home = gate.scope.home?.id ?? '';
    assert.ok(home, '일의 컨텍스트가 있다');
    const names = async (browserContextId?: string) => {
      const { cookies } = (await host.send('Storage.getCookies', {
        ...(browserContextId ? { browserContextId } : {}),
      })) as { cookies: { name: string }[] };
      return cookies.map((c) => c.name).sort();
    };
    try {
      assert.deepEqual(await names(home), ['mine'], '다른 사이트의 쿠키는 넘기지 않는다');
      const browser = await playwright().chromium.connectOverCDP(gate.url, { timeout: 10_000 });
      const context = browser.contexts()[0];
      assert.ok(context);
      const page = await context.newPage();
      await page.goto(`${base}/cookie`);
      assert.equal(await page.evaluate<string>('document.cookie'), 'mine=v-mine');
      const made = gate.tabs().filter((id) => id !== gate.tabs()[0]);
      for (const targetId of made) {
        const { targetInfo } = (await host.send('Target.getTargetInfo', { targetId })) as {
          targetInfo: { browserContextId: string };
        };
        assert.equal(targetInfo.browserContextId, home, 'AI가 연 탭도 일의 컨텍스트에');
      }
      await context.clearCookies();
      assert.deepEqual(await names(home), []);
      assert.ok((await names()).includes('other'), '로그인된 프로필의 쿠키는 그대로');
      await browser.close();
      assert.ok(
        (await host.pages()).has(gate.tabs()[0] ?? ''),
        '끝난 일의 탭 정리에 일의 탭도 보인다',
      );
    } finally {
      await gate.close();
    }
  });
});
