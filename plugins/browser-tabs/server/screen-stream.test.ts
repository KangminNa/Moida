import assert from 'node:assert/strict';
import type { Readable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import { FakeCdp } from './fake-cdp';
import { BrowserScreenGateway } from './screen.gateway';
import { ScreenCastGateway } from './screen-cast.gateway';
import { ScreenStream } from './screen-stream';

// 화면을 SSE로 (2026-11-29 "서버 브라우저 반응이 너무 느린데"): 묻지 않아도 그림이 오고,
// 받는 쪽이 밀리면 밀린 그림은 버리고 가장 새 그림만, 보는 쪽의 폭에 맞춰 흘려보내기를 다시 시작한다

let cdp: FakeCdp;
let screen: BrowserScreenGateway;
let casts: ScreenCastGateway;
const A = 'A'.repeat(32);
const D = 'D'.repeat(32);

before(async () => {
  cdp = await FakeCdp.start();
  screen = new BrowserScreenGateway('127.0.0.1', cdp.port);
  casts = new ScreenCastGateway(screen);
});
after(() => cdp.close());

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

const starts = (tab: string) =>
  cdp.calls.filter((c) => c.tab === tab && c.method === 'Page.startScreencast');

describe('ScreenStream', () => {
  test('처음에 탭 목록, 이어서 그림 (반응 속도 재기 칸과 함께), 폭에 맞춘 크기로 흘려보낸다', async () => {
    const fit = ScreenCastGateway.fitOf(390 * 3, false);
    const source = new ScreenStream(screen, casts, null, fit).readable();
    const read = reader(source);
    try {
      const tabs = await read();
      assert.equal(tabs.event, 'tabs');
      assert.equal(tabs.data.tab, A, '고르지 않으면 맨 앞 탭');
      const frame = await read();
      assert.equal(frame.event, 'frame');
      assert.equal(frame.data.tab, A);
      assert.equal(frame.data.seq, 1);
      assert.deepEqual([frame.data.width, frame.data.height], [1280, 720]);
      assert.equal(typeof frame.data.heldMs, 'number');
      assert.equal(typeof frame.data.chromeMs, 'number');
      assert.equal(frame.data.skipped, 0);
      assert.equal(starts(A)[0]?.params.maxWidth, 1280, '폰 폭(1170px)은 160씩 올려 1280');
      assert.equal(starts(A)[0]?.params.quality, 60);
    } finally {
      source.destroy();
    }
  });

  test('묻지 않아도 클릭 뒤 바뀐 그림이 바로 온다', async () => {
    const source = new ScreenStream(
      screen,
      casts,
      A,
      ScreenCastGateway.fitOf(1280, false),
    ).readable();
    const read = reader(source);
    try {
      assert.equal((await read()).event, 'tabs');
      const first = await read();
      const started = Date.now();
      await casts.control(A, { type: 'click', x: 5, y: 5, count: 1 });
      const next = await read();
      assert.equal(next.event, 'frame');
      assert.ok(Number(next.data.seq) > Number(first.data.seq));
      assert.ok(Date.now() - started < 500, `${Date.now() - started}ms`);
    } finally {
      source.destroy();
    }
  });

  test('받는 쪽이 밀리면 밀린 그림은 버리고 가장 새 그림만 보낸다', async () => {
    const source = new ScreenStream(
      screen,
      casts,
      D,
      ScreenCastGateway.fitOf(1600, false),
    ).readable();
    const read = reader(source);
    try {
      assert.equal((await read()).event, 'tabs');
      const first = await read();
      // 받는 쪽이 읽지 않는 동안 그림 30장이 온다
      cdp.push(D, 30);
      await new Promise((r) => setTimeout(r, 200));
      const events: Event[] = [];
      for (;;) {
        const e = await read();
        if (e.event !== 'frame') continue;
        events.push(e);
        if (Number(e.data.seq) >= Number(first.data.seq) + 30) break;
      }
      assert.ok(events.length <= 3, `보낸 그림 ${events.length}장`);
      const last = events.at(-1);
      assert.equal(last?.data.seq, Number(first.data.seq) + 30, '가장 새 그림');
      assert.ok(Number(last?.data.skipped) > 0, '건너뛴 수를 알린다');
    } finally {
      source.destroy();
    }
  });

  test('더 넓은 쪽이 보면 크게 다시 시작하고, 떠나면 남은 쪽에 맞춰 줄인다', async () => {
    const narrow = new ScreenStream(
      screen,
      casts,
      A,
      ScreenCastGateway.fitOf(600, false),
    ).readable();
    const readNarrow = reader(narrow);
    await readNarrow();
    await readNarrow();
    const wide = new ScreenStream(
      screen,
      casts,
      A,
      ScreenCastGateway.fitOf(1600, false),
    ).readable();
    const readWide = reader(wide);
    try {
      await readWide();
      await readWide();
      const last = () => starts(A).at(-1)?.params;
      for (let i = 0; i < 50 && last()?.maxWidth !== 1600; i++)
        await new Promise((r) => setTimeout(r, 10));
      assert.equal(last()?.maxWidth, 1600);
      assert.equal(last()?.quality, 60);
      wide.destroy();
      for (let i = 0; i < 50 && last()?.maxWidth !== 640; i++)
        await new Promise((r) => setTimeout(r, 10));
      assert.deepEqual(
        [last()?.maxWidth, last()?.quality],
        [640, 50],
        '좁은 쪽만 남으면 640 · 화질 50',
      );
      assert.ok(cdp.calls.some((c) => c.tab === A && c.method === 'Page.stopScreencast'));
    } finally {
      narrow.destroy();
      wide.destroy();
    }
  });
});

describe('보는 쪽에 맞춘 크기 · 화질', () => {
  test('폭을 160씩 올려 640~1600 사이로, 좁거나 느리면 화질 50', () => {
    assert.deepEqual(ScreenCastGateway.fitOf(null, false), { size: 1600, quality: 60 });
    assert.deepEqual(ScreenCastGateway.fitOf(2560, false), { size: 1600, quality: 60 });
    assert.deepEqual(ScreenCastGateway.fitOf(1170, false), { size: 1280, quality: 60 });
    assert.deepEqual(ScreenCastGateway.fitOf(300, false), { size: 640, quality: 50 });
    assert.deepEqual(ScreenCastGateway.fitOf(900, false), { size: 960, quality: 50 });
    assert.deepEqual(ScreenCastGateway.fitOf(1440, true), { size: 1440, quality: 50 });
  });
});
