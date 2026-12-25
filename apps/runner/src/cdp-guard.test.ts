import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { pause } from './backoff';
import { BrowserHost } from './browser-host';
import { CdpFilter, GateScope } from './cdp-filter';
import { CdpGate } from './cdp-gate';
import { FetchGuard } from './cdp-guard';
import { PageFilter } from './cdp-page-filter';
import { TestChromium } from './testing/test-chromium';

// 관문의 바깥 가로채기 (2026-11-30, 브라우저 설계 1번 B단계): AI 쪽의 Fetch 명령은 막고, 탭이 붙으면 관문이 먼저 가로채기를 건다.

describe('바깥 가로채기 (메시지만)', () => {
  const guarded = () => new CdpFilter(new GateScope(['A']), new FetchGuard(['https://ok.example']));

  test('AI 쪽의 Fetch · 옛 가로채기 명령은 막는다', () => {
    const filter = guarded();
    for (const method of ['Fetch.disable', 'Fetch.enable', 'Network.setRequestInterception']) {
      const relay = filter.fromClient(JSON.stringify({ id: 1, method, sessionId: 'S-A' }));
      assert.equal(relay.up.length, 0, method);
      assert.match(relay.down[0] ?? '', /관문이 막았어요/);
    }
    const page = new PageFilter(new FetchGuard([]));
    assert.equal(page.fromClient(JSON.stringify({ id: 2, method: 'Fetch.disable' })).up.length, 0);
  });

  test('허락한 탭이 붙으면 가로채기를 위로 먼저 보내고, 가로챈 요청은 아래로 내려 보내지 않고 판단한다', () => {
    const filter = guarded();
    const attached = filter.fromUpstream(
      JSON.stringify({
        method: 'Target.attachedToTarget',
        params: {
          sessionId: 'S-A',
          targetInfo: { targetId: 'A', type: 'page' },
          waitingForDebugger: true,
        },
      }),
    );
    assert.equal(attached.down.length, 1);
    assert.equal(JSON.parse(attached.up[0] ?? '{}').method, 'Fetch.enable');
    assert.equal(JSON.parse(attached.up[0] ?? '{}').sessionId, 'S-A');
    const paused = (url: string) =>
      filter.fromUpstream(
        JSON.stringify({
          method: 'Fetch.requestPaused',
          sessionId: 'S-A',
          params: { requestId: 'r1', request: { url } },
        }),
      );
    const out = paused('https://evil.example/x.js');
    assert.equal(out.down.length, 0, '가로챈 요청은 Playwright에 알리지 않는다');
    assert.equal(JSON.parse(out.up[0] ?? '{}').method, 'Fetch.failRequest');
    assert.equal(
      JSON.parse(paused('https://ok.example/a').up[0] ?? '{}').method,
      'Fetch.continueRequest',
    );
    assert.equal(
      JSON.parse(paused('data:text/plain,1').up[0] ?? '{}').method,
      'Fetch.continueRequest',
    );
    const iframe = filter.fromUpstream(
      JSON.stringify({
        method: 'Target.attachedToTarget',
        sessionId: 'S-A',
        params: { sessionId: 'S-F', targetInfo: { targetId: 'F', type: 'iframe' } },
      }),
    );
    assert.equal(JSON.parse(iframe.up[0] ?? '{}').sessionId, 'S-F', '탭 안의 iframe에도 건다');
    const reply = filter.fromUpstream(JSON.stringify({ id: FetchGuard.ID_FROM, result: {} }));
    assert.equal(reply.down.length, 0, '관문이 보낸 명령의 답은 삼킨다');
  });
});

describe('바깥 가로채기 (실제 Chromium)', { skip: TestChromium.skip }, () => {
  let chromium: TestChromium;
  let host: BrowserHost;
  let site: Server;
  let base: string;
  let away: string;
  let hits = 0;

  before(async () => {
    site = createServer((req, res) => {
      if (req.headers.host?.startsWith('localhost')) hits += 1;
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<title>t</title>');
    });
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
    const port = (site.address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;
    away = `http://localhost:${port}`;
    chromium = await TestChromium.start();
    host = new BrowserHost(chromium.endpoint);
  });

  after(async () => {
    host.close();
    await chromium.stop();
    site.closeAllConnections();
    site.close();
  });

  test('탭 단위 연결도 가로채기가 걸리고, 그 연결에서 Fetch를 끄려 해도 바깥 요청은 막힌다', async () => {
    const gate = await CdpGate.open(host, [await host.openTab(`${base}/start`)], [base]);
    try {
      const [tab] = (await (await fetch(`${gate.url}/json/list`)).json()) as {
        webSocketDebuggerUrl: string;
      }[];
      const socket = new WebSocket(String(tab?.webSocketDebuggerUrl));
      await new Promise((done) => socket.addEventListener('open', done, { once: true }));
      const replies = new Map<number, Record<string, unknown>>();
      socket.addEventListener('message', (event) => {
        const message = JSON.parse(String(event.data)) as { id?: number };
        if (typeof message.id === 'number') replies.set(message.id, message);
      });
      const ask = async (id: number, method: string, params: object = {}) => {
        socket.send(JSON.stringify({ id, method, params }));
        for (let i = 0; i < 100 && !replies.has(id); i++) await pause(50);
        return replies.get(id) as { error?: unknown; result?: { result?: { value?: unknown } } };
      };
      const off = await ask(1, 'Fetch.disable');
      assert.ok(off.error, 'AI 쪽에서 가로채기를 끄지 못한다');
      hits = 0;
      const tried = await ask(2, 'Runtime.evaluate', {
        expression: `fetch('${away}/x').then(() => 'reached', () => 'blocked')`,
        awaitPromise: true,
        returnByValue: true,
      });
      assert.equal(tried.result?.result?.value, 'blocked');
      assert.equal(hits, 0);
      // 탭 이동 자체도 막고 막은 출처로 센다 (2026-11-30, 막힌 출처 승인 요청에 쓴다)
      await ask(3, 'Page.navigate', { url: `${away}/page` });
      for (let i = 0; i < 40 && !gate.blocked().has(away); i++) await pause(50);
      assert.equal(hits, 0, '막힌 이동은 사이트에 닿지 않는다');
      assert.ok(gate.blocked().has(away), JSON.stringify([...gate.blocked()]));
      socket.close();
    } finally {
      await gate.close();
    }
  });
});
