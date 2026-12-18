import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { L2, L2Ask } from './l2';
import { PreferLocalL2, ServerL2 } from './server-l2';

// 서버의 빠른 모델 (T2): 이 컴퓨터의 claude가 있으면 그것, 없으면 서버에 l2.ask

const ask: L2Ask = {
  goal: 'g',
  task: 't',
  screen: 's',
  verbs: ['browser.press (write)'],
  tried: [],
};

function port(onAsk: (id: string) => void) {
  let n = 0;
  return {
    connected: true,
    askL2: () => {
      n += 1;
      const id = `id-${n}`;
      queueMicrotask(() => onAsk(id));
      return id;
    },
  };
}

test('서버의 답 글을 명령으로 읽는다', async () => {
  const l2 = new ServerL2();
  l2.attach(
    port((id) =>
      l2.answered(id, { text: '{"steps":[{"hand":"browser","verb":"press"}],"done":true}' }),
    ),
  );
  const answer = await l2.next(ask, new AbortController().signal);
  assert.equal(answer.done, true);
  assert.equal(answer.steps[0]?.verb, 'press');
});

test('서버가 no_server로 답하면 stuck에 까닭', async () => {
  const l2 = new ServerL2();
  l2.attach(port((id) => l2.answered(id, { error: 'no_server' })));
  const answer = await l2.next(ask, new AbortController().signal);
  assert.match(answer.stuck ?? '', /서버 러너/);
});

test('연결이 없으면 바로 stuck', async () => {
  const l2 = new ServerL2();
  assert.equal(l2.ready, false);
  const answer = await l2.next(ask, new AbortController().signal);
  assert.match(answer.stuck ?? '', /연결/);
});

test('이 컴퓨터의 claude가 떠 있으면 그것을 쓴다', async () => {
  const local: L2 = {
    ready: true,
    model: 'haiku',
    next: async () => ({ steps: [], done: true, stuck: null }),
  };
  const server = new ServerL2();
  server.attach(port(() => assert.fail('서버에 묻지 않는다')));
  const l2 = new PreferLocalL2(local, server);
  assert.equal(l2.model, 'haiku');
  assert.equal((await l2.next(ask, new AbortController().signal)).done, true);
  const off = new PreferLocalL2({ ...local, ready: false }, server);
  assert.equal(off.model, 'server');
});
