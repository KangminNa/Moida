import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ContextMaker,
  type ContextParts,
  type RunnerAnswer,
  type RunnerAsk,
  type ShareLast,
} from './context-maker';
import type { ContextAsk } from './share-window';

// 첫 질문에만 붙인다 · 늦거나 실패하면 빈 글이다 (F1)
const dir = mkdtempSync(join(tmpdir(), 'context-maker-'));
const never = new Promise<never>(() => {});
const ask = (sessionId: string, more: Partial<ContextAsk> = {}): ContextAsk => ({
  tool: 'claude_code',
  sessionId,
  transcript: null,
  cwd: '/srv/app',
  prompt: '소식지 지금도 해?',
  ...more,
});

function maker(over: Partial<ContextParts> = {}, ms?: number) {
  const asked: RunnerAsk[] = [];
  const lasts: ShareLast[] = [];
  const order: string[] = [];
  const it = new ContextMaker(
    {
      on: (tool) => tool === 'claude_code',
      push: async () => void order.push('push'),
      token: async () => 'mem',
      runner: async (a): Promise<RunnerAnswer> => {
        order.push('runner');
        asked.push(a);
        return { state: 'attached', text: '지난 글' };
      },
      done: (last) => lasts.push(last),
      ...over,
    },
    ms,
  );
  return { it, asked, lasts, order };
}

test('첫 질문이면 방금 바뀐 세션을 올린 뒤 고르게 하고, 지금 세션을 알린다', async () => {
  const m = maker();
  assert.equal(await m.it.make(ask('a')), '지난 글');
  assert.deepEqual(m.order, ['push', 'runner']);
  const { ms, ...rest } = m.asked[0] as RunnerAsk;
  assert.deepEqual(rest, {
    request: '소식지 지금도 해?',
    client: 'claude_code:a',
    cwd: '/srv/app',
    token: 'mem',
  });
  assert.ok(ms > 10_000 && ms <= ContextMaker.TOTAL_MS);
  assert.equal(m.lasts[0]?.result, 'attached');
  assert.equal(await m.it.make(ask('a')), '', '같은 세션의 다음 질문');
  assert.equal(m.asked.length, 1);
});

test('이미 답이 있는 세션(이어 연 것)에는 붙이지 않는다. 질문만 있으면 첫 질문이다', async () => {
  const m = maker({ on: () => true });
  const file = (name: string, rows: object[]) => {
    const path = join(dir, `${name}.jsonl`);
    writeFileSync(path, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
    return path;
  };
  const user = { type: 'user', message: { role: 'user', content: '"assistant"라는 말' } };
  const first = file('first', [user]);
  assert.equal(await m.it.make(ask('b1', { transcript: first })), '지난 글');
  const resumed = file('resumed', [user, { type: 'assistant', message: { role: 'assistant' } }]);
  assert.equal(await m.it.make(ask('b2', { transcript: resumed })), '');
  const codex = file('codex', [
    { type: 'session_meta', payload: { id: 'x' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant' } },
  ]);
  assert.equal(await m.it.make(ask('b3', { tool: 'codex', transcript: codex })), '');
  assert.equal(await m.it.make(ask('b4', { transcript: join(dir, '없음.jsonl') })), '지난 글');
});

test('꺼 둔 도구 · 빗금 명령 · 빈 말은 건너뛴다. 빗금 명령 뒤의 질문은 첫 질문이다', async () => {
  const m = maker();
  assert.equal(await m.it.make(ask('c', { tool: 'codex' })), '');
  assert.equal(await m.it.make(ask('c', { prompt: '/model' })), '');
  assert.equal(await m.it.make(ask('c', { prompt: '  ' })), '');
  assert.equal(m.asked.length, 0);
  assert.equal(await m.it.make(ask('c')), '지난 글');
});

test('늦거나 실패하면 빈 글이고 그렇게 알린다', async () => {
  const cases: Partial<ContextParts>[] = [
    { runner: () => never },
    { token: () => never },
    { token: () => Promise.reject(new Error('승인 끝남')) },
    { runner: async () => ({ state: 'failed', text: '' }) },
  ];
  for (const over of cases) {
    const m = maker(over, 60);
    const at = Date.now();
    assert.equal(await m.it.make(ask('d')), '');
    assert.ok(Date.now() - at < 1000);
    assert.equal(m.lasts[0]?.result, 'late');
  }
  const none = maker({ runner: async () => ({ state: 'none', text: '' }) });
  assert.equal(await none.it.make(ask('d')), '');
  assert.equal(none.lasts[0]?.result, 'none');
});

test('올리기가 늦거나 실패해도 고르기는 한다', async () => {
  const slow = maker({ push: () => never });
  const at = Date.now();
  assert.equal(await slow.it.make(ask('e')), '지난 글');
  assert.ok(Date.now() - at >= ContextMaker.PUSH_MS - 50);
  const broken = maker({ push: () => Promise.reject(new Error('망')) });
  assert.equal(await broken.it.make(ask('e')), '지난 글');
});
