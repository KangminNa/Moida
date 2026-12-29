import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import type { RunView } from '../run-board';
import { Buddy, type BuddyView, type ChatStanding } from './buddy';
import { BuddyPrefs, readChoice } from './buddy-prefs';

// 따라다니는 O.D가 무엇을 보일지 (V2, docs/허브.md 5p장)
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
const RUN = {
  scriptId: 's1',
  goal: '알림 설정 바꾸기',
  steps: [
    { state: 'done', label: '설정 열기' },
    { state: 'now', label: "'저장' 누르기" },
  ],
} as unknown as RunView;

function make(ready = false) {
  const views: BuddyView[] = [];
  const standing = new Map<string, ChatStanding>();
  const asked: string[] = [];
  const buddy = new Buddy({
    show: (v) => views.push(v),
    board: async (id) => {
      asked.push(id);
      return standing.get(id) ?? null;
    },
    ready: () => ready,
  });
  const live = (taskId: string, state: string, more: object = {}) =>
    buddy.heard({
      taskId,
      chatId: `c-${taskId}`,
      title: `일 ${taskId}`,
      doing: '읽는 중',
      spent: null,
      thought: '',
      text: '',
      state,
      dir: null,
      files: [],
      ...more,
    });
  const last = () => views.at(-1);
  return { buddy, views, standing, asked, live, last };
}

describe('따라다니는 O.D', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 }));
  afterEach(() => mock.timers.reset());

  test('일하면 제목 · 하는 일 · 생각을 보이고, 끝나면 8초 뒤 사라진다', async () => {
    const { live, last, views } = make();
    live('a', 'work', { thought: '만료 확인이 늦어요.' });
    assert.deepEqual(last(), {
      mood: 'work',
      title: '일 a',
      doing: '읽는 중',
      thought: '만료 확인이 늦어요.',
      more: 0,
      moda: 1,
      outside: false,
      chatId: 'c-a',
    });
    live('a', 'done', { doing: '고쳤어요' });
    await flush();
    assert.deepEqual([last()?.mood, last()?.doing, last()?.thought], ['done', '고쳤어요', '']);
    mock.timers.tick(Buddy.DONE_MS - 1);
    assert.equal(last()?.mood, 'done');
    mock.timers.tick(2);
    assert.equal(last()?.mood, null);
    const n = views.length;
    live('b', 'gone');
    assert.equal(views.length, n, '바뀌지 않으면 보내지 않는다');
  });

  test('직접 연 세션: 기다림이 먼저, 같은 모습이면 Moda가 먼저, 멈춤 · 로그아웃이 지우지 않는다', () => {
    const { buddy, live, last } = make();
    const at = (mood: 'work' | 'wait' | 'done') =>
      buddy.direct('direct:codex:s', { title: 'Codex · moida', doing: mood, mood });
    at('work');
    assert.deepEqual([last()?.outside, last()?.moda, buddy.working], [true, 0, false]);
    live('a', 'work');
    assert.deepEqual([last()?.title, last()?.more, last()?.moda], ['일 a', 1, 1]);
    at('wait');
    assert.deepEqual([last()?.mood, last()?.outside, last()?.moda], ['wait', true, 1]);
    buddy.ran(RUN);
    assert.equal(last()?.mood, 'hand', '손대는 동안은 Moda의 손을 보인다');
    buddy.ran(null);
    buddy.halted();
    mock.timers.tick(Buddy.HALT_MS + 1);
    buddy.clear();
    assert.equal(last()?.title, 'Codex · moida');
    at('done');
    mock.timers.tick(Buddy.DONE_MS + 1);
    assert.equal(last()?.mood, null);
  });

  test('답을 기다리는 대화가 먼저다. 끝나며 물은 것도 답할 때까지 남는다', async () => {
    const { live, last, standing, asked } = make();
    live('a', 'work');
    standing.set('c-b', { state: 'done', ask: '로그인 화면으로 보낼까요?' });
    live('b', 'done', { doing: '정리했어요' });
    await flush();
    assert.deepEqual(
      [last()?.mood, last()?.doing, last()?.more, last()?.chatId],
      ['wait', '로그인 화면으로 보낼까요?', 1, 'c-b'],
    );
    mock.timers.tick(Buddy.ASK_MS);
    await flush();
    assert.equal(last()?.mood, 'wait', '8초가 지나도 남는다');
    assert.ok(asked.length >= 2, '이어 묻는다');
    // 사람이 웹에서 답했다: 새 회차가 같은 대화의 앞 것을 대신한다
    live('b2', 'work', { chatId: 'c-b' });
    assert.deepEqual([last()?.mood, last()?.more], ['work', 1]);
  });

  test('나눈 일을 기다리면 일하는 중, 승인을 기다리면 기다림', async () => {
    const { live, last, standing } = make();
    standing.set('c-a', { state: 'working', ask: null });
    live('a', 'waiting');
    await flush();
    assert.deepEqual([last()?.mood, last()?.doing], ['work', '이어서 할 때를 기다려요']);
    standing.set('c-b', { state: 'waiting_approval', ask: null });
    live('b', 'waiting');
    await flush();
    assert.deepEqual([last()?.mood, last()?.doing], ['wait', '승인을 기다려요']);
  });

  test('손대는 동안에는 지금 단계를. 끝난 뒤 4초는 남는다', () => {
    const { buddy, live, last } = make();
    buddy.ran(RUN);
    assert.deepEqual(
      [last()?.mood, last()?.title, last()?.doing, last()?.chatId],
      ['hand', '알림 설정 바꾸기', "'저장' 누르기", null],
    );
    buddy.ran(null);
    assert.equal(last()?.mood, 'work');
    mock.timers.tick(Buddy.LINGER_MS + 1);
    assert.equal(last()?.mood, null);
    live('a', 'work', { thought: '저장이 아래에 있어요.' });
    buddy.ran(RUN);
    assert.deepEqual(
      [last()?.mood, last()?.title, last()?.thought, last()?.more],
      ['hand', '일 a', '저장이 아래에 있어요.', 0],
    );
  });

  test('실패는 그 세션을 열거나 다시 일할 때까지 남는다', () => {
    const { buddy, live, last } = make();
    live('a', 'failed', { doing: '로그인이 풀렸어요' });
    mock.timers.tick(60_000);
    assert.deepEqual([last()?.mood, last()?.doing], ['fail', '로그인이 풀렸어요']);
    buddy.opened('c-a');
    assert.equal(last()?.mood, null);
  });

  test('숨기면 하던 일은 안 보이고, 새 일이 생기면 다시 보인다', () => {
    const { buddy, live, last } = make();
    live('a', 'work');
    buddy.hide();
    assert.equal(last()?.mood, null);
    live('a', 'work', { doing: '쓰는 중' });
    buddy.ran(RUN);
    buddy.ran(null);
    assert.equal(last()?.mood, null);
    live('b', 'work');
    assert.equal(last()?.chatId, 'c-b');
  });

  test('서버의 일을 숨겨도 이어지는 스크립트에는 안 나오고, 1분 조용한 뒤에는 나온다', () => {
    const { buddy, last } = make();
    buddy.ran(RUN);
    buddy.hide();
    buddy.ran(null);
    mock.timers.tick(20_000);
    buddy.ran(RUN);
    assert.equal(last()?.mood, null);
    buddy.ran(null);
    mock.timers.tick(Buddy.QUIET_MS + 5_000);
    buddy.ran(RUN);
    assert.equal(last()?.mood, 'hand');
  });

  test('멈추면 2초 알리고 사라진다. 설정으로 끄거나 생각만 뺄 수 있다', () => {
    const { buddy, live, last } = make();
    live('a', 'work', { thought: '생각.' });
    buddy.set({ show: true, thoughts: false, stay: true, bar: 'off' });
    assert.equal(last()?.thought, '');
    buddy.set({ show: false, thoughts: true, stay: true, bar: 'off' });
    assert.equal(last()?.mood, null);
    buddy.set({ show: true, thoughts: true, stay: true, bar: 'off' });
    buddy.halted();
    assert.deepEqual([last()?.mood, last()?.doing], ['halt', '멈췄어요']);
    mock.timers.tick(Buddy.HALT_MS + 1);
    assert.equal(last()?.mood, null);
  });

  test('로그인했으면 일이 없을 때도 남는다. 숨기면 새 일이 끝난 뒤에 다시', () => {
    const { buddy, live, last } = make(true);
    buddy.here();
    assert.deepEqual([last()?.mood, last()?.doing, last()?.chatId], ['idle', '', null]);
    buddy.hide();
    assert.equal(last()?.mood, null);
    mock.timers.tick(Buddy.QUIET_MS * 2);
    buddy.here();
    assert.equal(last()?.mood, null, '시간이 지나도 숨은 채로');
    live('a', 'work');
    assert.equal(last()?.mood, 'work');
    live('a', 'gone');
    assert.equal(last()?.mood, 'idle');
    buddy.set({ show: true, thoughts: true, stay: false, bar: 'off' });
    assert.equal(last()?.mood, null);
    buddy.set({ show: false, thoughts: true, stay: true, bar: 'off' });
    assert.equal(last()?.mood, null);
  });
});

test('설정: 읽지 못하면 모두 켬, 쓴 것을 다시 읽는다', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'od-')), 'a', 'hub-buddy.json');
  const prefs = new BuddyPrefs(path);
  assert.deepEqual(prefs.read(), { show: true, thoughts: true, stay: true, bar: 'alt-space' });
  prefs.write({ show: false, thoughts: true, stay: false, bar: 'off' });
  assert.deepEqual(prefs.read(), { show: false, thoughts: true, stay: false, bar: 'off' });
  assert.deepEqual(readChoice({ type: 'buddyPrefs', stay: true, show: 'x' }), { stay: true });
  // 정해 둔 단축키만 받는다
  assert.deepEqual(readChoice({ bar: 'ctrl-shift-space' }), { bar: 'ctrl-shift-space' });
  assert.deepEqual(readChoice({ bar: 'enter' }), {});
  writeFileSync(path, '{');
  assert.deepEqual(prefs.read(), { show: true, thoughts: true, stay: true, bar: 'alt-space' });
});
