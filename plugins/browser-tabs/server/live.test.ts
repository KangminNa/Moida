import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LiveBrowser } from './live';
import { LiveJobView, LiveListView } from './live-views';

// 도는 일의 탭 · 탭의 주인 (2026-11-30, 2026-12-03 탭 주인 하나): 서버 메모리의 값. 공간(보는 사람)마다 따로다.

const T1 = '019a0000-0000-7000-8000-000000000001';
const T2 = '019a0000-0000-7000-8000-000000000002';
const MIN = 60_000;
const idle = { tabId: null, url: null, done: false, help: false, canHold: false, step: null };

describe('도는 일의 탭', () => {
  test('러너가 알린 탭을 공간마다 보인다', () => {
    const live = new LiveBrowser();
    live.report('s1', T1, { ...idle, tabId: 'A', url: 'https://naver.com/' }, 0);
    live.report('s2', T2, { ...idle, tabId: 'B', url: 'https://b.com/' }, 0);
    const mine = live.list('s1', MIN);
    assert.deepEqual(
      mine.map((j) => j.tabId),
      ['A'],
      '다른 공간의 일은 보이지 않는다',
    );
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

  test('콘솔에 주는 모양 (screen/live): 탭의 주인이 실린다', () => {
    const view = new LiveListView([
      { ...idle, taskId: T1, tabId: 'A', canHold: true, holdUntil: null, startedAt: 0, at: 0 },
      { ...idle, taskId: T2, tabId: 'B', help: true, holdUntil: null, startedAt: 0, at: 0 },
    ]);
    assert.deepEqual(JSON.parse(JSON.stringify(view)), {
      jobs: [
        {
          taskId: T1,
          tabId: 'A',
          url: null,
          done: false,
          help: false,
          owner: 'task',
          canHold: true,
          holdUntil: null,
          step: null,
          startedAt: '1970-01-01T00:00:00.000Z',
        },
        {
          taskId: T2,
          tabId: 'B',
          url: null,
          done: false,
          help: true,
          owner: 'me',
          canHold: false,
          holdUntil: null,
          step: null,
          startedAt: '1970-01-01T00:00:00.000Z',
        },
      ],
    });
  });

  test('같이 하기로 멈춘 일은 관리자의 탭이고 결재 기한(30분) 동안 남는다', () => {
    const live = new LiveBrowser();
    live.report('s1', T1, { ...idle, tabId: 'A', help: true }, 0);
    const [helped] = live.list('s1', 29 * MIN);
    assert.ok(helped && LiveBrowser.owner(helped, 29 * MIN) === 'me');
    assert.equal(live.list('s1', 30 * MIN + 1).length, 0);
    live.report('s1', T2, { ...idle, tabId: 'B', help: true }, 0);
    live.report('s1', T2, { ...idle, tabId: 'B' }, MIN);
    const [back] = live.list('s1', MIN);
    assert.ok(back && LiveBrowser.owner(back, MIN) === 'task', '이어서 하면 일에게 돌아간다');
  });
});

describe('탭의 주인 (2026-12-03)', () => {
  test('내가 하기 · 돌려주기: 관문이 있는 도는 일만, 10분 뒤 · 돌려주면 일에게', () => {
    const live = new LiveBrowser();
    live.report('s1', T1, { ...idle, tabId: 'A' }, 0);
    assert.equal(live.own('s1', T1, 'me', 0), null, '관문이 없으면 쥘 수 없다');
    live.report('s1', T1, { ...idle, tabId: 'A', canHold: true }, 0);
    assert.equal(live.own('s2', T1, 'me', 0), null, '다른 공간은 못 쥔다');
    const job = live.own('s1', T1, 'me', 0);
    assert.ok(job && LiveBrowser.owner(job, 9 * MIN) === 'me');
    assert.equal(LiveBrowser.owner(job, 10 * MIN + 1), 'task', '기한이 지나면 일에게');
    live.report('s1', T1, { ...idle, tabId: 'A', canHold: true }, MIN);
    const after = live.list('s1', MIN)[0];
    assert.ok(after && LiveBrowser.held(after, MIN), '러너의 알림은 쥔 것을 풀지 않는다');
    live.own('s1', T1, 'task', 2 * MIN);
    const released = live.list('s1', 2 * MIN)[0];
    assert.ok(released && !LiveBrowser.held(released, 2 * MIN));
    live.own('s1', T1, 'me', 2 * MIN);
    live.report('s1', T1, { ...idle, tabId: 'A', done: true }, 3 * MIN);
    const ended = live.list('s1', 3 * MIN)[0];
    assert.ok(ended && !LiveBrowser.held(ended, 3 * MIN), '끝나면 풀린다');
  });

  test('내가 누르면 내가 잡는다: 도는 일의 탭을 조작하면 관리자의 것, 조작할 때마다 다시 10분', () => {
    const live = new LiveBrowser();
    live.report('s1', T1, { ...idle, tabId: 'A', canHold: true }, 0);
    live.report('s1', T2, { ...idle, tabId: 'B' }, 0);
    assert.equal(live.touch('s1', 'Z', 0), null, '일의 탭이 아니면 쥐지 않는다');
    assert.equal(live.touch('s1', 'B', 0), null, '관문이 없는 일(둘러보기)은 쥐지 않는다');
    assert.equal(live.touch('s2', 'A', 0), null, '다른 공간의 일은 쥐지 않는다');
    assert.equal(live.recent('s1', MIN), true, '조작은 적는다 (콘솔 화면이 새 탭을 따라가지 않게)');
    assert.equal(live.recent('s1', 3 * MIN + 1), false);
    const job = live.touch('s1', 'A', 0);
    assert.ok(job && LiveBrowser.owner(job, 9 * MIN) === 'me');
    live.touch('s1', 'A', 9 * MIN);
    assert.equal(LiveBrowser.owner(job, 18 * MIN), 'me', '조작할 때마다 다시 센다');
  });

  test('러너에게 주는 답에 held가 실린다', () => {
    const live = new LiveBrowser();
    live.report('s1', T1, { ...idle, tabId: 'A', canHold: true }, 0);
    const job = live.own('s1', T1, 'me', 0);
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

  test('단계: 명령이 없던 알림은 앞의 단계를 두고, 시작한 때는 처음 알린 때다', () => {
    const live = new LiveBrowser();
    const click = { kind: 'click' as const, x: 10, y: 20 };
    live.report('s1', T1, { ...idle, tabId: 'A', canHold: true }, 0);
    live.report('s1', T1, { ...idle, tabId: 'A', canHold: true, step: click }, 1_000);
    live.report('s1', T1, { ...idle, tabId: 'A', canHold: true }, 4_000);
    const [job] = live.list('s1', 4_000);
    assert.deepEqual(job?.step, { ...click, at: 1_000 });
    assert.equal(job?.startedAt, 0);
    const json = JSON.parse(JSON.stringify(new LiveListView(live.list('s1', 4_000), 4_000)));
    assert.equal(json.jobs[0].step.kind, 'click');
    assert.equal(json.jobs[0].startedAt, '1970-01-01T00:00:00.000Z');
  });

  test('단계가 바뀌면 흘려보내기를 깨운다', async () => {
    const live = new LiveBrowser();
    live.report('s1', T1, { ...idle, tabId: 'A' });
    const stop = new AbortController();
    const woke = live.changed(stop.signal, 60_000).then(() => 'woke');
    live.report('s1', T1, { ...idle, tabId: 'A', step: { kind: 'type', x: null, y: null } });
    assert.equal(await woke, 'woke');
  });
});
