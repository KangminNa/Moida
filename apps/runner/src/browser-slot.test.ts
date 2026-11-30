import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { BrowserPages, BrowserTab } from './browser-page';
import { BrowserSlot } from './browser-slot';
import type { RunEvent } from './progress';
import { type LiveCalls, SiteTurn } from './site-turn';

// 브라우저 자리 (2026-11-30): 같은 사이트는 차례로, 다른 사이트는 함께, 전체는 한도까지. 사람이 쓰는 중이면 기다린다.

const tick = () => new Promise((done) => setImmediate(done));
const never = () => new AbortController().signal;

describe('브라우저 자리 (사이트 단위)', () => {
  test('다른 사이트는 함께 잡고, 같은 사이트는 앞이 놓을 때까지 기다린다', async () => {
    const slot = new BrowserSlot(3);
    const a = await slot.take(never(), 'naver.com');
    const b = await slot.take(never(), 'coupang.com');
    assert.ok(a && b, '다른 사이트 둘은 바로');
    let third: (() => void) | null = null;
    void slot.take(never(), 'naver.com').then((free) => {
      third = free;
    });
    await tick();
    assert.equal(third, null, '같은 사이트는 차례');
    a();
    await tick();
    assert.ok(third, '앞이 놓으면 받는다');
    b();
    (third as () => void)();
    assert.equal(slot.taken, 0);
  });

  test('전체 한도를 넘으면 사이트가 달라도 기다리고, 막힌 사이트는 건너뛰어 다음을 앉힌다', async () => {
    const slot = new BrowserSlot(2);
    const a = await slot.take(never(), 'a.com');
    const b = await slot.take(never(), 'b.com');
    const got: string[] = [];
    void slot.take(never(), 'a.com').then(() => got.push('a2'));
    void slot.take(never(), 'c.com').then(() => got.push('c'));
    await tick();
    assert.deepEqual(got, [], '한도 2');
    b?.();
    await tick();
    assert.deepEqual(got, ['c'], 'a.com은 아직 잡혀 있어 c.com이 먼저');
    a?.();
    await tick();
    assert.deepEqual(got, ['c', 'a2']);
  });

  test('관문이 없는 러너는 늘 하나씩, 서버가 알린 한도를 따른다', async () => {
    const solo = new BrowserSlot(3, false);
    assert.equal(solo.size, 1);
    const slot = new BrowserSlot(3);
    slot.apply({ siteLimit: 1, humanBusy: [] });
    assert.equal(slot.size, 1);
    slot.apply({ siteLimit: 99, humanBusy: [] });
    assert.equal(slot.size, 6, '최대 6');
    slot.apply({ siteLimit: null, humanBusy: [] });
    assert.equal(slot.size, 6, '옛 서버(null)면 그대로');
  });

  test('기다리다 멈추면 null이고 줄에서 빠진다', async () => {
    const slot = new BrowserSlot(1);
    const a = await slot.take(never(), 'a.com');
    const stop = new AbortController();
    const waiting = slot.take(stop.signal, 'b.com');
    stop.abort();
    assert.equal(await waiting, null);
    a?.();
    assert.equal(slot.taken, 0);
    assert.ok(await slot.take(never(), 'b.com'));
  });

  test('자리 이름은 등록 도메인이다 (로그인을 함께 쓰는 하위 도메인은 같은 자리)', () => {
    assert.equal(BrowserSlot.keyOf('https://blog.naver.com/x'), 'naver.com');
    assert.equal(BrowserSlot.keyOf('https://nid.naver.com/login'), 'naver.com');
    assert.equal(BrowserSlot.keyOf('https://www.example.co.kr/'), 'example.co.kr');
    assert.equal(BrowserSlot.keyOf('not a url'), BrowserSlot.ANY);
  });
});

describe('사이트 차례 (사람 우선)', () => {
  test('사람이 그 사이트를 쓰는 중이면 기다리며 알리고, 풀리면 잡는다. 다른 사이트는 그대로', async () => {
    const slot = new BrowserSlot(3);
    slot.apply({ siteLimit: 3, humanBusy: ['naver.com'] });
    const told: unknown[] = [];
    const calls = {
      report: async (_id: string, now: unknown) => {
        told.push(now);
      },
    } as unknown as LiveCalls;
    const turn = new SiteTurn(slot, calls, 't1');
    const other = await new SiteTurn(slot, null, 't2').take('https://coupang.com/', never());
    assert.ok(other, '다른 사이트는 바로');
    const waited: string[] = [];
    const noted = (e: RunEvent) => waited.push(e.body.split(':')[0] ?? '');
    let free: (() => void) | null = null;
    const stop = new AbortController();
    void turn.take('https://blog.naver.com/', stop.signal, noted).then((f) => {
      free = f;
    });
    await tick();
    assert.deepEqual(waited, ['naver.com']);
    assert.deepEqual(told[0], { waiting: 'naver.com' });
    assert.equal(free, null);
    stop.abort();
    await tick();
    assert.equal(free, null, '멈추면 잡지 않는다');
  });

  test('이 일의 탭: 관문이 허락한 탭 중 마지막, 관문이 없으면 새로 생긴 탭', () => {
    const tab = (id: string) => ({ id, url: `https://a.com/${id}` }) as BrowserTab;
    const tabs = [tab('1'), tab('2'), tab('3')];
    assert.equal(SiteTurn.mine(tabs, new Set(['2', '9']), new Set())?.id, '2');
    assert.equal(SiteTurn.mine(tabs, null, new Set(['1']))?.id, '3');
    assert.equal(SiteTurn.mine(tabs, new Set(['9']), new Set()), null);
  });

  test('탭을 알리고, 자리를 놓으면 끝남을 알린다', async () => {
    const told: { tab?: BrowserTab; done?: boolean }[] = [];
    const calls = {
      report: async (_id: string, now: { tab?: BrowserTab; done?: boolean }) => {
        told.push(now);
      },
    } as unknown as LiveCalls;
    const pages = {
      tabs: async () => [{ id: 'T1', url: 'https://a.com/' }],
    } as unknown as BrowserPages;
    const turn = new SiteTurn(new BrowserSlot(), calls, 't1');
    const free = await turn.take('https://a.com/', never());
    turn.follow(pages, new Set(['T1']), new Set());
    await tick();
    free?.();
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(told[0]?.tab?.id, 'T1');
    assert.equal(told.at(-1)?.done, true, '자리를 놓으면 끝남');
  });
});
