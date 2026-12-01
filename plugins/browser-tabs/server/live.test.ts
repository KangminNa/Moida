import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LiveBrowser } from './live';
import { LiveJobView, LiveListView } from './live-views';

// 사람이 쓰는 중 · 도는 일의 탭 (2026-11-30): 서버 메모리의 값. 공간(보는 사람)마다 따로다.

const T1 = '019a0000-0000-7000-8000-000000000001';
const T2 = '019a0000-0000-7000-8000-000000000002';
const MIN = 60_000;
const idle = { tabId: null, url: null, waiting: null, done: false, help: false, canHold: false };

describe('사람이 쓰는 중', () => {
  test('조작한 사이트는 3분 동안 쓰는 중이고, 다른 공간에는 보이지 않는다', () => {
    const live = new LiveBrowser();
    live.touch('s1', 'naver.com', 0);
    assert.deepEqual(
      live.busy('s1', MIN).map((b) => b.domain),
      ['naver.com'],
    );
    assert.deepEqual(live.busy('s2', MIN), [], '보는 사람별');
    assert.equal(live.recent('s1', MIN), true);
    assert.equal(live.recent('s2', MIN), false);
    assert.deepEqual(live.busy('s1', 3 * MIN + 1), [], '3분 뒤 풀린다');
  });

  test('지금 하게 하기: 그 사이트만 30분 동안 쓰는 중에서 빠진다 (다시 조작해도)', () => {
    const live = new LiveBrowser();
    live.touch('s1', 'naver.com', 0);
    live.touch('s1', 'coupang.com', 0);
    live.yieldTo('s1', 'naver.com', MIN);
    live.touch('s1', 'naver.com', 2 * MIN);
    assert.deepEqual(
      live.busy('s1', 2 * MIN).map((b) => b.domain),
      ['coupang.com'],
    );
    live.touch('s1', 'naver.com', 32 * MIN);
    assert.deepEqual(
      live.busy('s1', 32 * MIN).map((b) => b.domain),
      ['naver.com'],
      '30분 뒤에는 다시 사람 우선',
    );
  });

  test('도메인은 등록 도메인 (http(s)만)', () => {
    assert.equal(LiveBrowser.domainOf('https://blog.naver.com/a'), 'naver.com');
    assert.equal(LiveBrowser.domainOf('chrome://newtab'), null);
  });
});

describe('도는 일의 탭', () => {
  test('러너가 알린 탭 · 기다림을 공간마다 보이고, 같은 사이트를 기다리는 동안 기다린 때는 그대로', () => {
    const live = new LiveBrowser();
    live.report('s1', T1, { ...idle, waiting: 'naver.com' }, 0);
    live.report('s1', T1, { ...idle, waiting: 'naver.com' }, MIN);
    live.report('s2', T2, { ...idle, tabId: 'B', url: 'https://b.com/' }, MIN);
    const mine = live.list('s1', MIN);
    assert.equal(mine.length, 1, '다른 공간의 일은 보이지 않는다');
    assert.equal(mine[0]?.waitingSince, 0);
    live.report('s1', T1, { ...idle, tabId: 'A', url: 'https://naver.com/' }, 2 * MIN);
    const [job] = live.list('s1', 2 * MIN);
    assert.equal(job?.tabId, 'A');
    assert.equal(job?.waiting, null);
    assert.equal(job?.waitingSince, null);
  });

  test('끝난 일은 30초, 소식이 끊긴 일은 2분 뒤 빠진다', () => {
    const live = new LiveBrowser();
    live.report('s1', T1, { ...idle, tabId: 'A', done: true }, 0);
    live.report('s1', T2, { ...idle, tabId: 'B' }, 0);
    assert.equal(live.list('s1', 29_000).length, 2);
    assert.deepEqual(
      live.list('s1', 31_000).map((j) => j.taskId),
      [T2],
    );
    assert.equal(live.list('s1', 2 * MIN + 1).length, 0);
  });

  test('콘솔에 주는 모양 (screen/live)', () => {
    const view = new LiveListView(
      [
        {
          ...idle,
          taskId: T1,
          tabId: 'A',
          waiting: 'naver.com',
          waitingSince: 0,
          holdUntil: null,
          at: 0,
        },
      ],
      [{ domain: 'naver.com', until: 3 * MIN }],
    );
    assert.deepEqual(JSON.parse(JSON.stringify(view)), {
      jobs: [
        {
          taskId: T1,
          tabId: 'A',
          url: null,
          waiting: 'naver.com',
          waitingSince: '1970-01-01T00:00:00.000Z',
          done: false,
          help: false,
          canHold: false,
          holdUntil: null,
        },
      ],
      human: [{ domain: 'naver.com', until: '1970-01-01T00:03:00.000Z' }],
    });
  });

  test('같이 하기로 멈춘 일은 결재 기한(30분) 동안 남는다', () => {
    const live = new LiveBrowser();
    live.report('s1', T1, { ...idle, tabId: 'A', help: true }, 0);
    assert.equal(live.list('s1', 29 * MIN)[0]?.help, true);
    assert.equal(live.list('s1', 30 * MIN + 1).length, 0);
    live.report('s1', T2, { ...idle, tabId: 'B', help: true }, 0);
    live.report('s1', T2, { ...idle, tabId: 'B' }, MIN);
    assert.equal(live.list('s1', MIN)[0]?.help, false, '이어서 하면 같이 하기가 풀린다');
  });
});

describe('내가 하기 (2026-12-01)', () => {
  test('관문이 있는 도는 일만 쥐고, 10분 뒤 · 넘기면 풀린다', () => {
    const live = new LiveBrowser();
    live.report('s1', T1, { ...idle, tabId: 'A' }, 0);
    assert.equal(live.hold('s1', T1, true, 0), null, '관문이 없으면 쥘 수 없다');
    live.report('s1', T1, { ...idle, tabId: 'A', canHold: true }, 0);
    assert.equal(live.hold('s2', T1, true, 0), null, '다른 공간은 못 쥔다');
    const job = live.hold('s1', T1, true, 0);
    assert.ok(job && LiveBrowser.held(job, 9 * MIN));
    assert.equal(LiveBrowser.held(job, 10 * MIN + 1), false, '기한이 지나면 AI에게');
    live.report('s1', T1, { ...idle, tabId: 'A', canHold: true }, MIN);
    const after = live.list('s1', MIN)[0];
    assert.ok(after && LiveBrowser.held(after, MIN), '러너의 알림은 쥔 것을 풀지 않는다');
    live.hold('s1', T1, false, 2 * MIN);
    const released = live.list('s1', 2 * MIN)[0];
    assert.ok(released && !LiveBrowser.held(released, 2 * MIN));
    live.hold('s1', T1, true, 2 * MIN);
    live.report('s1', T1, { ...idle, tabId: 'A', done: true }, 3 * MIN);
    const ended = live.list('s1', 3 * MIN)[0];
    assert.ok(ended && !LiveBrowser.held(ended, 3 * MIN), '끝나면 풀린다');
  });

  test('러너에게 주는 답에 held가 실린다', () => {
    const live = new LiveBrowser();
    live.report('s1', T1, { ...idle, tabId: 'A', canHold: true }, 0);
    const job = live.hold('s1', T1, true, 0);
    assert.ok(job);
    const json = JSON.parse(JSON.stringify(new LiveJobView(job, MIN)));
    assert.equal(json.held, true);
    assert.equal(json.hold_until, '1970-01-01T00:10:00.000Z');
  });

  test('바뀌면 기다리는 흘려보내기를 깨운다', async () => {
    const live = new LiveBrowser();
    const stop = new AbortController();
    const woke = live.changed(stop.signal, 60_000).then(() => 'woke');
    live.report('s1', T1, { ...idle, tabId: 'A' });
    assert.equal(await woke, 'woke');
  });
});
