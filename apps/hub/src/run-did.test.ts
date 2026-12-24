import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RunDid } from './run-did';
import type { ScriptSpec } from './script';

// 화면 일의 결과를 script.end에 싣는 것 (D1c-1, docs/허브.md 5m장)

const spec = (verb: string) =>
  ({
    goal: '민준에게 비밀 약속 보내기',
    scope: { hands: ['desktop'] },
    steps: [
      { kind: 'exact', hand: 'desktop', verb, args: { app: 'kakaotalk', goal: '비밀 약속' } },
    ],
    limits: { seconds: 60, retries: 0, l2_turns: 0 },
  }) as unknown as ScriptSpec;

const flight = (over: object) => ({
  outputs: [
    {
      app: 'KakaoTalk',
      with: '민준',
      read: '비밀 약속',
      done: false,
      stuck: '민준이 없어요',
      why: 'no_change',
      turns: 7,
      model: 'sonnet',
      ms: { total: 41_000, look: 1, think: 1, act: 1, person: 10_000 },
      presses: { all: 5, named: 4, routine: 2 },
      steps: { done: 1, left: ['비밀 약속 보내기'] },
      log: ['비밀 약속'],
      ...over,
    },
  ],
});
const END = { status: 'done', summary: '마쳤어요' };

test('해냈는지와 까닭 · 차례 · 사람을 뺀 시간만 싣는다. 친 글 · 상대 · 모델의 말은 없다', () => {
  const data = new RunDid(spec('do'), false).mark('script.end', END, flight({}));
  assert.deepEqual(JSON.parse(JSON.stringify(data)), {
    ...END,
    did: {
      done: false,
      why: 'no_change',
      app: 'KakaoTalk',
      turns: 7,
      ms: 31_000,
      model: 'sonnet',
      pressed: 5,
      named: 4,
      routine: 2,
      steps: { done: 1, total: 2 },
    },
  });
  assert.doesNotMatch(JSON.stringify(data), /민준|비밀/);
  const done = new RunDid(spec('do'), false).mark('script.end', END, flight({ done: true }));
  assert.equal('why' in (done.did as object), false);
});

test('손이 던져 끝난 일: 권한 · 시간은 까닭으로, 거절 · 멈춤 · 자리에 없음은 싣지 않는다', () => {
  const end = (status: string, code?: string) => {
    const did = new RunDid(spec('do'), false);
    if (code) did.mark('step.fail', { step: 0, code }, undefined);
    const data = did.mark('script.end', { status, summary: '' }, { outputs: [] });
    return (data.did as { why?: string } | undefined)?.why;
  };
  assert.equal(end('failed', 'os_permission'), 'blocked');
  assert.equal(end('failed', 'out_of_scope'), 'blocked');
  assert.equal(end('failed'), 'timeout');
  assert.equal(end('stopped', 'declined'), undefined);
  assert.equal(end('stopped'), undefined);
  assert.equal(end('failed', 'unconfirmed'), undefined);
});

test('화면 일이 아닌 스크립트와 미리 보기에는 싣지 않는다', () => {
  assert.equal(new RunDid(spec('press'), false).mark('script.end', END, flight({})), END);
  assert.equal(new RunDid(spec('do'), true).mark('script.end', END, flight({})), END);
});
