import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { type DirectItem, DirectSessions } from './direct-sessions';
import { DirectWindow } from './direct-window';

function make() {
  const figures: [string, string | null][] = [];
  let items: readonly DirectItem[] = [];
  const sessions = new DirectSessions({
    changed: (now) => {
      items = now;
    },
    figure: (key, f) => figures.push([key.split(':')[2] ?? '', f && f.mood]),
  });
  const say = (event: string, session = 's', more: object = {}) =>
    sessions.heard({
      tool: 'claude_code',
      event,
      session,
      folder: 'moida',
      cwd: '/srv/moida',
      agent: 'main',
      act: 'bash',
      ...more,
    });
  return { sessions, say, figures, state: (n = 0) => items[n]?.state, items: () => items };
}

describe('직접 연 세션의 상태', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 }));
  afterEach(() => mock.timers.reset());

  test('말함 → 허락 → 이어서 → 끝 → 닫음', () => {
    const { say, state, items, figures } = make();
    for (const [event, want] of [
      ['UserPromptSubmit', 'work'],
      ['PermissionRequest', 'wait'],
      ['PostToolUse', 'work'],
      ['Stop', 'done'],
      ['PostToolUse', 'done'],
      ['UserPromptSubmit', 'work'],
      ['StopFailure', 'fail'],
      ['UserPromptSubmit', 'work'],
      ['Interrupt', 'halt'],
    ] as const) {
      say(event);
      assert.equal(state(), want, event);
    }
    say('SessionEnd');
    assert.deepEqual(items(), []);
    assert.deepEqual(figures.at(-1), ['s', null]);
  });

  test('기다리는 동안 다른 도구가 끝나도 그대로 기다린다. 거절한 물음은 조금 뒤의 소식으로 풀린다', () => {
    const { say, state } = make();
    say('PermissionRequest');
    say('PostToolUse', 's', { act: 'read' });
    assert.equal(state(), 'wait');
    mock.timers.tick(DirectSessions.WAIT_LOOSE_MS + 1);
    say('PostToolUse', 's', { act: 'read', agent: 'sub' });
    assert.equal(state(), 'wait', '다른 에이전트의 소식으로는 풀지 않는다');
    say('PostToolUse', 's', { act: 'read' });
    assert.equal(state(), 'work');
  });

  test('세션이 섞이지 않고, 기다리는 것이 맨 위다', () => {
    const { say, items } = make();
    say('UserPromptSubmit', 'a');
    say('UserPromptSubmit', 'b');
    say('UserPromptSubmit', 'a', { tool: 'codex' });
    say('PermissionRequest', 'a');
    assert.deepEqual(
      items().map((i) => [i.key, i.state]),
      [
        ['direct:claude_code:a', 'wait'],
        ['direct:claude_code:b', 'work'],
        ['direct:codex:a', 'work'],
      ],
    );
  });

  test('소식이 끊기면 확인 안 됨으로 바꾸고 나중에 뺀다. 소식이 오면 미룬다', () => {
    const { say, state, items } = make();
    say('UserPromptSubmit');
    mock.timers.tick(DirectSessions.QUIET_MS - 1);
    say('PostToolUse');
    mock.timers.tick(DirectSessions.QUIET_MS - 1);
    assert.equal(state(), 'work');
    mock.timers.tick(5);
    assert.equal(state(), 'quiet');
    mock.timers.tick(DirectSessions.KEEP_MS + 5);
    assert.deepEqual(items(), []);
  });
});

test('창구는 모양이 틀린 것을 받지 않는다', () => {
  const good = {
    tool: 'codex',
    event: 'Stop',
    session: 's',
    folder: 'moida',
    cwd: '/srv/moida',
    agent: 'a',
    act: 'b',
    files: ['/srv/moida/a.ts'],
  };
  assert.deepEqual(DirectWindow.eventOf(JSON.stringify({ ...good, prompt: '비밀' })), good);
  const files = ['a.ts', 3, `/${'x'.repeat(1000)}`, ...Array(30).fill('/b.ts')];
  const seen = DirectWindow.eventOf(JSON.stringify({ ...good, files }))?.files;
  assert.deepEqual([seen?.length, new Set(seen)], [17, new Set(['/b.ts'])]);
  assert.equal(DirectWindow.eventOf(JSON.stringify({ ...good, cwd: undefined }))?.cwd, null);
  for (const bad of [{ tool: 'x' }, { session: '' }, { folder: 'x'.repeat(81) }, { act: 1 }])
    assert.equal(DirectWindow.eventOf(JSON.stringify({ ...good, ...bad })), null);
  assert.equal(DirectWindow.eventOf('{'), null);
});
