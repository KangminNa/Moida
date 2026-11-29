import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { OriginProbe } from './origin-probe';
import { TestChromium } from './testing/test-chromium';

// 막힌 출처의 확인 로드 (2026-11-29): 첫 로드에서만 다른 출처의 스크립트를 부르는 페이지를 러너가 다시 열어
// 그 출처를 센다. 허용 출처 밖으로는 어떤 요청도 나가지 않는다 (다른 출처 서버에 도착 0번).

describe('막힌 출처 확인 로드 (실제 Chromium)', { skip: TestChromium.skip }, () => {
  let chromium: TestChromium;
  let site: Server;
  let cdn: Server;
  let origin: string;
  let cdnOrigin: string;
  /** 사이트 · 다른 출처 서버에 도착한 경로 */
  const siteHits: string[] = [];
  const cdnHits: string[] = [];

  const listen = async (server: Server): Promise<string> => {
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  before(async () => {
    cdn = createServer((req, res) => {
      cdnHits.push(String(req.url));
      res.setHeader('content-type', 'text/javascript');
      res.end('document.title = "그려짐";');
    });
    cdnOrigin = await listen(cdn);
    site = createServer((req, res) => {
      siteHits.push(String(req.url));
      if (req.url === '/own.js') {
        res.setHeader('content-type', 'text/javascript');
        return res.end('window.own = 1;');
      }
      res.setHeader('content-type', 'text/html; charset=utf-8');
      // 첫 로드에서만 다른 출처의 스크립트를 부른다 (인스타그램의 화면 스크립트처럼)
      res.end(`<!doctype html><html><head><meta charset="utf-8"><title>빈 화면</title>
<script src="/own.js"></script><script src="${cdnOrigin}/app.js"></script></head><body></body></html>`);
    });
    origin = await listen(site);
    chromium = await TestChromium.start();
  });

  after(async () => {
    await chromium.stop();
    for (const s of [site, cdn]) {
      s.closeAllConnections();
      s.close();
    }
  });

  test('허용 출처 밖의 출처를 세고 내보내지 않는다. 허용 출처의 요청은 그대로, 탭은 닫는다', async () => {
    const probe = new OriginProbe(chromium.endpoint, 500, 10_000);
    const blocked = await probe.blocked(
      `${origin}/tags/cafe`,
      [origin],
      AbortSignal.timeout(20_000),
    );
    assert.deepEqual([...blocked.keys()], [cdnOrigin], JSON.stringify([...blocked]));
    assert.deepEqual(cdnHits, [], '다른 출처 서버에는 요청이 도착하지 않는다');
    assert.ok(siteHits.includes('/tags/cafe') && siteHits.includes('/own.js'), siteHits.join());
    const tabs = (await (await fetch(`${chromium.endpoint}/json/list`)).json()) as {
      url: string;
    }[];
    assert.equal(
      tabs.some((t) => t.url.startsWith(origin)),
      false,
      '확인 로드의 탭은 닫는다',
    );
  });

  test('일하는 동안 센 것과 합친다. page_url이 허용 출처 밖이면 열지 않는다', async () => {
    const probe = new OriginProbe(chromium.endpoint, 300, 10_000);
    const seen = new Map([['https://ads.example', 2]]);
    const merged = await probe.withSeen(
      seen,
      { pageUrl: `${origin}/` },
      [origin],
      AbortSignal.timeout(20_000),
    );
    assert.deepEqual(new Set(merged.keys()), new Set(['https://ads.example', cdnOrigin]));
    const before = siteHits.length;
    const outside = await probe.blocked(`${cdnOrigin}/x`, [origin], AbortSignal.timeout(5_000));
    assert.equal(outside.size, 0);
    assert.equal(siteHits.length, before);
    assert.deepEqual(cdnHits, []);
  });
});
