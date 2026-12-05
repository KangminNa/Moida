import assert from 'node:assert/strict';
import type { Readable } from 'node:stream';
import { after, afterEach, before, describe, test } from 'node:test';
import { FakeCdp } from './fake-cdp';
import { BrowserScreenGateway } from './screen.gateway';
import { ScreenCastGateway } from './screen-cast.gateway';
import { ScreenClear } from './screen-clear';
import { ScreenStream } from './screen-stream';

// 앞 탭 따라가기 · 쿠키 · 캐시 지우기 (2026-12-05 "탭이 잘 안따라가네", 2026-11-29 "캐시랑 쿠키 날리는 것도"):
// 콘솔 화면은 Chrome의 앞 탭(목록의 맨 앞)이 바뀌면 그 탭으로 옮기고, 승인 카드 · 아직 빈 탭은 따라가지 않는다

let cdp: FakeCdp;
let screen: BrowserScreenGateway;
let casts: ScreenCastGateway;
const A = 'A'.repeat(32);
const E = 'E'.repeat(32);
const fit = ScreenCastGateway.fitOf(1280, false);

before(async () => {
  cdp = await FakeCdp.start();
  screen = new BrowserScreenGateway('127.0.0.1', cdp.port);
  casts = new ScreenCastGateway(screen);
});
after(() => cdp.close());
afterEach(() => {
  cdp.targets = cdp.targets.filter((t) => t.id !== E);
});

type Event = { event: string; data: Record<string, unknown> };

/** SSE 글자를 사건으로 읽는다 (주석 줄은 건너뛴다). 부를 때마다 사건 하나 */
function reader(source: Readable): () => Promise<Event> {
  const chunks = source[Symbol.asyncIterator]();
  let buffer = '';
  return async () => {
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (block.startsWith(':')) continue;
        const event = /^event: (.+)$/m.exec(block)?.[1] ?? '';
        const data = JSON.parse(/^data: (.+)$/m.exec(block)?.[1] ?? '{}');
        return { event, data };
      }
      const next = await chunks.next();
      if (next.done) throw new Error('끝났어요');
      buffer += String(next.value);
    }
  };
}

/** 다음 tabs 사건 (그림은 건너뛴다) */
async function nextTabs(read: () => Promise<Event>): Promise<Event> {
  for (;;) {
    const e = await read();
    if (e.event === 'tabs') return e;
  }
}

/** 페이지가 새 탭을 연다 (Chrome처럼 목록의 앞에) */
const opens = (url: string) => cdp.targets.unshift({ id: E, type: 'page', title: '새 탭', url });
/** Chrome에서 탭 하나를 앞으로 올린다 (목록의 맨 앞으로) */
function raise(id: string): void {
  const at = cdp.targets.findIndex((t) => t.id === id);
  const [tab] = cdp.targets.splice(at, 1);
  if (tab) cdp.targets.unshift(tab);
}

describe('앞 탭 따라가기', () => {
  test('보는 중에 생긴 탭으로 옮기고 followed로 알린다. 이어서 그 탭의 그림이 온다', async () => {
    const source = new ScreenStream(screen, casts, null, fit, true).readable();
    const read = reader(source);
    try {
      const first = await read();
      assert.equal(first.data.tab, A);
      assert.equal(first.data.followed, null);
      opens('https://new.example/');
      const moved = await nextTabs(read);
      assert.equal(moved.data.tab, E);
      assert.equal(moved.data.followed, E);
      let frame = await read();
      while (frame.event !== 'frame') frame = await read();
      assert.equal(frame.data.tab, E, '새 탭의 그림');
    } finally {
      source.destroy();
    }
  });

  test('Chrome에서 다른 탭을 앞으로 올리면 그 탭으로, 다시 올리면 돌아온다. 화면을 만진 뒤에도 같다', async () => {
    cdp.targets.push({ id: E, type: 'page', title: '뒤 탭', url: 'https://back.example/' });
    const source = new ScreenStream(screen, casts, null, fit, true).readable();
    const read = reader(source);
    try {
      const first = await read();
      assert.equal(first.data.tab, A);
      raise(E);
      const moved = await nextTabs(read);
      assert.equal(moved.data.tab, E);
      assert.equal(moved.data.followed, E);
      raise(A);
      const back = await nextTabs(read);
      assert.equal(back.data.tab, A);
      assert.equal(back.data.followed, A);
    } finally {
      raise(A);
      source.destroy();
    }
  });

  test('아직 빈 탭(about:blank)은 주소가 생길 때까지 기다린다', async () => {
    const source = new ScreenStream(screen, casts, null, fit, true).readable();
    const read = reader(source);
    try {
      await read();
      opens('about:blank');
      const blank = await nextTabs(read);
      assert.equal(blank.data.tab, A);
      assert.equal(blank.data.followed, null);
      const tab = cdp.targets.find((t) => t.id === E);
      if (tab) tab.url = 'https://new.example/page';
      const moved = await nextTabs(read);
      assert.equal(moved.data.followed, E);
    } finally {
      source.destroy();
    }
  });

  test('콘솔에서 고른 탭으로 열면 첫 목록의 앞 탭으로 튕기지 않고, 그 탭이 앞에 오면 그대로', async () => {
    cdp.targets.push({ id: E, type: 'page', title: '뒤 탭', url: 'https://back.example/' });
    const source = new ScreenStream(screen, casts, E, fit, true).readable();
    const read = reader(source);
    try {
      const first = await read();
      assert.equal(first.data.tab, E, '고른 탭');
      raise(E);
      const listed = await nextTabs(read);
      assert.equal(listed.data.tab, E);
      assert.equal(listed.data.followed, null, '이미 보는 탭');
    } finally {
      raise(A);
      source.destroy();
    }
  });

  test('처음 목록에서는 옮기지 않고 맨 앞 탭을 보이며, follow가 아니면(승인 카드) 옮기지 않는다', async () => {
    opens('https://before.example/');
    const source = new ScreenStream(screen, casts, null, fit, true).readable();
    const read = reader(source);
    try {
      const first = await read();
      assert.equal(first.data.tab, E, '맨 앞 탭');
      assert.equal(first.data.followed, null);
    } finally {
      source.destroy();
    }
    cdp.targets = cdp.targets.filter((t) => t.id !== E);
    const card = new ScreenStream(screen, casts, null, fit, false).readable();
    const readCard = reader(card);
    try {
      await readCard();
      opens('https://new.example/');
      const listed = await nextTabs(readCard);
      assert.equal(listed.data.tab, A);
      assert.equal(listed.data.followed, null);
    } finally {
      card.destroy();
    }
  });
});

describe('쿠키 · 캐시 지우기', () => {
  test('이 사이트만: 그 호스트로 가는 쿠키와 출처의 저장소. 다른 사이트 쿠키는 남는다. 쓴 빈 탭은 닫는다', async () => {
    const before = cdp.calls.length;
    const tabs = cdp.targets.length;
    assert.equal(await screen.clearSite(['https://shop.example.com']), 2);
    const calls = cdp.calls.slice(before);
    assert.deepEqual(
      calls.filter((c) => c.method === 'Network.deleteCookies').map((c) => c.params.name),
      ['sid', 'pref'],
    );
    assert.deepEqual(
      calls.filter((c) => c.method === 'Storage.clearDataForOrigin').map((c) => c.params.origin),
      ['https://shop.example.com'],
    );
    assert.equal(cdp.targets.length, tabs, '빈 탭은 닫는다');
  });

  test('전부: 모든 쿠키 · HTTP 캐시', async () => {
    const before = cdp.calls.length;
    assert.equal(await screen.clearAll(), 3);
    assert.deepEqual(
      cdp.calls.slice(before).map((c) => c.method),
      ['Network.getAllCookies', 'Network.clearBrowserCookies', 'Network.clearBrowserCache'],
    );
  });

  test('탭 주소의 출처 · 사이트가 그 호스트와 쿠키를 나누는가', async () => {
    assert.equal(await screen.tabUrl(A), 'https://example.com/');
    await assert.rejects(screen.tabUrl('Z'.repeat(32)), /닫힌 탭/);
    assert.equal(ScreenClear.originOf('https://shop.example.com/a?b'), 'https://shop.example.com');
    assert.throws(() => ScreenClear.originOf('about:blank'), /지울 사이트가 없어요/);
    assert.throws(() => ScreenClear.originOf('chrome://settings'), /지울 사이트가 없어요/);
    assert.ok(ScreenClear.shares('https://example.com', 'shop.example.com'));
    assert.ok(ScreenClear.shares('https://shop.example.com', 'example.com'));
    assert.ok(ScreenClear.shares('https://*.example.com', 'a.example.com'));
    assert.ok(ScreenClear.shares('http://localhost:8080', 'localhost'));
    assert.ok(!ScreenClear.shares('https://example.org', 'example.com'));
    assert.ok(!ScreenClear.shares('https://notexample.com', 'example.com'));
  });
});
