import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { FastPickOutcome } from './hub-fast-pick';
import { Job } from './job';
import { Json } from './json';
import { QuickModels } from './quick-models';

// 빠른 길을 지난 일: 지난 세션이 필요 없으면 고르지 않고, 앱에 준비한 시간을 알린다 (docs/허브.md 5e장)
const URL = 'http://127.0.0.1:1/mcp';
const stop = new AbortController().signal;
const job = (chat: object = {}) =>
  Job.from(
    Json.of({
      task: {
        id: 't1',
        kind: 'general',
        title: '대화',
        payload: { chat: { chatId: 'c1', turn: 1, ...chat } },
      },
      instruction: '표 만들어줘',
      agent: { name: 'Moda', role: '', tool: 'claude' },
      run_token: 'r',
    }),
  );

function quick(out: Partial<FastPickOutcome>) {
  const lines: string[] = [];
  const config = {
    skillsDir: join(__dirname, '../../../skills'),
    tellApp: (l: string) => lines.push(l),
  };
  const it = new QuickModels({} as never, {} as never, config, { info: () => {} });
  let chose = 0;
  const done = { answer: null, brief: null, past: true, spent: {}, ...out };
  Object.assign(it.fastPick, { before: async () => done });
  Object.assign(it.chooser, {
    choose: async () => {
      chose += 1;
      return null;
    },
  });
  const said = () => lines.map((l) => JSON.parse(l.slice('live '.length)));
  return { it, said, chose: () => chose };
}

test('지난 세션이 필요한 일만 고르는 모델을 부른다', async () => {
  for (const [past, times] of [
    [true, 1],
    [false, 0],
  ] as const) {
    const { it, said, chose } = quick({ past });
    const next = await it.before(job(), URL, stop);
    assert.ok('job' in next);
    await it.context(next.job, URL, stop);
    assert.equal(chose(), times);
    assert.equal(said().length, 1);
    assert.equal(said()[0].state, 'ready');
  }
});

test('빠른 길에서 끝나면 화면 · 동작에 쓴 시간을 준비와 나눠 알린다', async () => {
  const { it, said } = quick({
    answer: '보냈어요',
    past: false,
    spent: { screen: 5, hands: 2, moda: 1 },
  });
  assert.deepEqual(await it.before(job(), URL, stop), { answer: '보냈어요' });
  const { spent, ...line } = said()[0];
  assert.deepEqual(line, { taskId: 't1', chatId: 'c1', state: 'ready' });
  assert.deepEqual({ ...spent, ready: 0 }, { screen: 5, hands: 2, moda: 1, ready: 0 });
});
