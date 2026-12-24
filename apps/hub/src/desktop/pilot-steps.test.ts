import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPilot } from './pilot-answer';
import { PilotSteps } from './pilot-steps';

const STEPS = [
  { do: '메모 추가', until: '추가했습니다' },
  { do: '일정 등록' },
  { do: '글 올리기' },
];
const say = (over: object) => readPilot(JSON.stringify({ say: '', do: [{ wait: 1 }], ...over }));
const steps = () => new PilotSteps(PilotSteps.read(STEPS));

test('단계: 지금 하는 단계의 앞은 끝난 것이고, 다음 모델에게는 하다가 멈춘 것으로 알린다', () => {
  const s = steps();
  assert.deepEqual(s.lines(false).slice(1, 3), [
    '1. [지금] 메모 추가 → 끝난 모습: 추가했습니다',
    '2. 일정 등록',
  ]);
  s.add(say({ step: 2 }));
  s.add(say({}));
  s.add(null);
  assert.match(s.lines(true)[1] ?? '', /^1\. \[끝남\]/);
  assert.match(s.lines(true)[2] ?? '', /^2\. \[하다가 멈춤/);
  assert.deepEqual(s.view(), { steps: { done: 1, left: ['일정 등록', '글 올리기'] } });
});

test('단계: 앞 단계가 덜 됐으면 되돌아가고, 없는 번호는 마지막 단계로 본다', () => {
  const s = steps();
  s.add(say({ step: 3 }));
  s.add(say({ step: 1 }));
  assert.deepEqual(s.view(), { steps: { done: 0, left: STEPS.map((x) => x.do) } });
  s.add(say({ step: 9 }));
  assert.deepEqual(s.view(), { steps: { done: 2, left: ['글 올리기'] } });
  s.add(say({ do: [], done: true }));
  assert.deepEqual(s.view(), { steps: { done: 3, left: [] } });
});

test('단계: 없으면 글도 결과도 그대로다', () => {
  const s = new PilotSteps(PilotSteps.read(undefined));
  assert.deepEqual([s.lines(true), s.view()], [[], {}]);
  assert.equal(say({ step: '2' })?.step, null);
});
