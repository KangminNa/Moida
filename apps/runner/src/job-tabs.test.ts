import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { pause } from './backoff';
import { BrowserHost } from './browser-host';
import { BrowserPages } from './browser-page';
import { DevToolsSession } from './browser-tabs';
import { JobTabs } from './job-tabs';
import { TestChromium } from './testing/test-chromium';

// 사이트 일이 연 탭의 수명 (실제 Chromium, 2026-11-30): 일이 끝나면 그 일이 연 기본 프로필의 탭만 닫고,
// 승인을 기다리는 탭은 남겼다가 같은 작업이 다시 끝날 때 · 클릭이 끝날 때 · 오래되면 닫는다. 빈 컨텍스트(탭 읽기)의 탭은 건드리지 않는다.

describe('사이트 일의 탭 닫기 (실제 Chromium)', { skip: TestChromium.skip }, () => {
  let chromium: TestChromium;
  let pages: BrowserPages;
  const signal = () => AbortSignal.timeout(10_000);
  const open = async () => (await pages.open('about:blank#job', signal())).id;
  /** 지금 열린 탭. 닫기(/json/close)는 답한 뒤에 탭이 사라지므로 닫은 것이 목록에서 빠질 때까지 잠깐 기다린다 */
  const ids = async () => {
    let seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      seen = new Set((await pages.tabs(signal())).map((t) => t.id));
      if (![...closing].some((id) => seen.has(id))) break;
      await pause(100);
    }
    closing.clear();
    return seen;
  };
  /** 닫혔어야 할 탭 (다음 ids()가 기다린다) */
  const closing = new Set<string>();
  const expectGone = (...gone: string[]) => {
    for (const id of gone) closing.add(id);
  };

  before(async () => {
    chromium = await TestChromium.start();
    pages = new BrowserPages(chromium.endpoint);
  });

  after(async () => {
    await chromium.stop();
  });

  test('일이 연 탭만 닫고, 그 전부터 있던 탭은 그대로', async () => {
    const tabs = new JobTabs(new BrowserHost(chromium.endpoint));
    const human = await open();
    const start = await ids();
    const a = await open();
    const b = await open();
    const closed = await tabs.settle('task-1', start, null);
    expectGone(a, b);
    assert.equal(closed, 2);
    const now = await ids();
    assert.ok(now.has(human));
    assert.ok(!now.has(a) && !now.has(b));
  });

  test('실패한 일도(승인 없음) 연 탭을 닫는다 · 승인을 기다리는 탭은 하나만 남긴다', async () => {
    const tabs = new JobTabs(new BrowserHost(chromium.endpoint));
    const start = await ids();
    const held = await open();
    const other = await open();
    await tabs.settle('task-2', start, held);
    expectGone(other);
    const now = await ids();
    assert.ok(now.has(held), '붙잡은 클릭의 탭은 남는다');
    assert.ok(!now.has(other));
    assert.deepEqual(tabs.keptTabs(), [held]);
  });

  test('남긴 탭은 다른 작업이 끝날 때 닫지 않고, 같은 작업이 다시 끝날 때 닫는다', async () => {
    const tabs = new JobTabs(new BrowserHost(chromium.endpoint));
    let start = await ids();
    const held = await open();
    await tabs.settle('task-3', start, held);
    start = await ids();
    await open();
    await tabs.settle('task-other', start, null);
    assert.ok((await ids()).has(held), '다른 작업은 남긴 탭을 건드리지 않는다');
    start = await ids();
    await tabs.settle('task-3', start, null);
    expectGone(held);
    assert.ok(!(await ids()).has(held), '같은 작업이 다시 끝나면 앞서 남긴 탭을 닫는다');
    assert.deepEqual(tabs.keptTabs(), []);
  });

  test('오래 남은 탭은 다음 일이 끝날 때 닫는다', async () => {
    let clock = 1_000;
    const tabs = new JobTabs(new BrowserHost(chromium.endpoint), () => clock);
    const start = await ids();
    const held = await open();
    await tabs.settle('task-4', start, held);
    clock += JobTabs.KEEP_MS + 1;
    await tabs.settle('task-5', await ids(), null);
    expectGone(held);
    assert.ok(!(await ids()).has(held));
  });

  test('같이 하기의 탭은 짧은 기한(ttl)이 지나면 저절로 닫는다 · 그 전에 같은 작업이 이어 쓰면 닫지 않는다 (2026-11-30)', async () => {
    const tabs = new JobTabs(new BrowserHost(chromium.endpoint));
    const start = await ids();
    const held = await open();
    await tabs.settle('task-h1', start, held, 200);
    assert.deepEqual(tabs.keptTabs(), [held]);
    await pause(400);
    expectGone(held);
    assert.ok(!(await ids()).has(held), '기한이 지나면 닫는다');
    assert.deepEqual(tabs.keptTabs(), []);
    const again = await open();
    await tabs.settle('task-h2', await ids(), again, 300);
    // 이어서 하기: 같은 작업이 다시 돌며 그 탭을 다시 남긴다(새 기한)
    await tabs.settle('task-h2', await ids(), again, JobTabs.KEEP_MS);
    await pause(500);
    assert.ok((await ids()).has(again), '앞 기한의 타이머는 새로 남긴 탭을 닫지 않는다');
    await tabs.settle('task-h2', await ids(), null);
    expectGone(again);
    await ids();
  });

  test('승인된 클릭이 끝나면: 결과까지 끝났으면 닫고, 사람이 이어서 할 탭은 남긴다', async () => {
    const tabs = new JobTabs(new BrowserHost(chromium.endpoint));
    let start = await ids();
    const done = await open();
    await tabs.settle('task-6', start, done);
    await tabs.clicked(done, true);
    expectGone(done);
    assert.ok(!(await ids()).has(done));
    start = await ids();
    const auth = await open();
    await tabs.settle('task-7', start, auth);
    await tabs.clicked(auth, false);
    assert.ok((await ids()).has(auth), '본인 인증 화면은 사람이 마치도록 남긴다');
    assert.deepEqual(tabs.keptTabs(), []);
  });

  test('빈 컨텍스트(탭 읽기)의 탭은 건드리지 않는다', async () => {
    const tabs = new JobTabs(new BrowserHost(chromium.endpoint));
    const start = await ids();
    const info = (await (await fetch(`${chromium.endpoint}/json/version`)).json()) as {
      webSocketDebuggerUrl: string;
    };
    const session = await DevToolsSession.open(info.webSocketDebuggerUrl, signal());
    try {
      const made = await session.send('Target.createBrowserContext', {});
      const context = String(made.browserContextId);
      const target = await session.send('Target.createTarget', {
        url: 'about:blank',
        browserContextId: context,
      });
      const mine = await open();
      await tabs.settle('task-8', start, null);
      expectGone(mine);
      const now = await ids();
      assert.ok(now.has(String(target.targetId)), '빈 컨텍스트의 탭은 남는다');
      assert.ok(!now.has(mine));
      await session.send('Target.disposeBrowserContext', { browserContextId: context });
    } finally {
      session.close();
    }
  });

  test('함께 시작한 일들은 서로의 새 컨텍스트를 치우지 않고, 탭이 다 닫힌 것은 다음에 치운다', async () => {
    const host = new BrowserHost(chromium.endpoint);
    try {
      const { made: routes } = host as unknown as { made: { ids: readonly string[] } };
      const first = host.openJobTab(['https://example.com']);
      // 첫 일이 컨텍스트만 만들고 탭은 아직 열지 않은 때에 다음 일이 치우기부터 한다
      while (routes.ids.length === 0) await new Promise((r) => setImmediate(r));
      const made = await Promise.all([first, host.openJobTab(['https://example.org'])]);
      for (const { targetId, contextId } of made)
        assert.equal(await host.contextOf(targetId), contextId);
      for (const { targetId } of made) await host.closeTab(targetId);
      for (let i = 0; i < 20; i++) {
        const open = new Set((await host.targets()).map((t) => t.targetId));
        if (!made.some((m) => open.has(m.targetId))) break;
        await pause(100);
      }
      await host.openJobTab(['https://example.com']);
      assert.equal(host.routeOf(made[0]?.contextId ?? ''), null);
    } finally {
      host.close();
    }
  });

  test('브라우저에 닿지 못하면 아무것도 닫지 않는다', async () => {
    const tabs = new JobTabs(new BrowserHost('http://127.0.0.1:9'));
    assert.equal(await tabs.settle('task-9', new Set(), null), 0);
  });
});
