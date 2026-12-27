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
import { PastHint } from './past-hint';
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
      skips: () => false,
      push: async () => void order.push('push'),
      token: async () => 'mem',
      runner: async (a): Promise<RunnerAnswer> => {
        order.push('runner');
        asked.push(a);
        return { state: 'attached', text: '지난 글' };
      },
      rules: async () => '',
      done: (last) => lasts.push(last),
      past: () => false,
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

test('모으지 않는 폴더의 질문은 고르지도 올리지도 않는다 (O5a)', async () => {
  const m = maker({ skips: (cwd) => cwd === '/srv/app', past: () => true });
  assert.equal(await m.it.make(ask('hidden')), '');
  assert.equal(await m.it.make(ask('hidden', { prompt: '지난번에 정한 거 뭐였지' })), '');
  assert.deepEqual(m.order, []);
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

test('"지난번"이라고 하면 뒤의 질문에도 안내 한 줄을 세 번까지 붙인다 (F2)', async () => {
  const m = maker({ past: () => true });
  assert.equal(await m.it.make(ask('f')), '지난 글');
  assert.equal(await m.it.make(ask('f', { prompt: '아까 그거 다시' })), '');
  const again = () => m.it.make(ask('f', { prompt: '지난번에 정한 대로 해줘' }));
  const line = await again();
  assert.match(line, /past_find/);
  assert.equal(line.includes('\n'), false);
  assert.deepEqual([await again(), await again(), await again()], [line, line, '']);
  assert.equal(m.asked.length, 1, '고르기는 첫 질문에만');
  const off = maker();
  await off.it.make(ask('f'));
  assert.equal(
    await off.it.make(ask('f', { prompt: '지난번 그거' })),
    '',
    'MCP가 없으면 안내도 없다',
  );
});

test('첫 질문에서 고르지 못하면 안내를 붙인다. 볼 것이 없다고 골랐으면 붙이지 않는다 (F2)', async () => {
  const late = maker({ past: () => true, runner: () => never }, 60);
  assert.match(await late.it.make(ask('g')), /past_find/);
  const none = { past: () => true, runner: async () => ({ state: 'none', text: '' }) as const };
  assert.equal(await maker(none).it.make(ask('g')), '');
  assert.match(await maker(none).it.make(ask('g', { prompt: '어제 한 거 이어서' })), /past_find/);
});

test('지난 일을 가리키는 말만 잡는다 (F2)', () => {
  for (const say of [
    '지난번처럼',
    '저번에 만든 것',
    '예전에 했던',
    '이전 세션 봐줘',
    '어제 뭐 했지',
    '12월 6일 작업',
    '2026-12-06에',
    'what did we do last time',
  ])
    assert.equal(PastHint.fits(say), true, say);
  for (const say of ['아까 그거', '방금 고친 것', '이 파일 고쳐줘', 'the last line', '다음 주에'])
    assert.equal(PastHint.fits(say), false, say);
});

test('되풀이된 지적은 고르지 못했을 때도 앞에 붙고, 첫 질문에만 붙는다', async () => {
  const cwds: (string | null)[] = [];
  const rules = async (cwd: string | null) => {
    cwds.push(cwd);
    return '- 한국어로 답한다';
  };
  const m = maker({ rules });
  assert.equal(await m.it.make(ask('r1')), '- 한국어로 답한다\n\n지난 글');
  assert.equal(await m.it.make(ask('r1')), '');
  assert.deepEqual(cwds, ['/srv/app']);
  const late = maker({ rules, runner: () => never }, 60);
  assert.equal(await late.it.make(ask('r2')), '- 한국어로 답한다');
  const broken = maker({ rules: () => Promise.reject(new Error('옛 서버')) });
  assert.equal(await broken.it.make(ask('r3')), '지난 글');
  const off = maker({ rules, on: () => false });
  assert.equal(await off.it.make(ask('r4')), '');
});
