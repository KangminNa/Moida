import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScriptEventRow, ScriptRow } from '../hub.tables';
import { ScriptSteps } from './script-steps.policy';

const row = (status: string) =>
  ({ status, script: { steps: [{ verb: 'do' }] } }) as unknown as ScriptRow;
const event = (kind: string, data: object) => ({ kind, data }) as unknown as ScriptEventRow;

test('화면을 보며 하는 단계는 모델이 차례마다 한 말이 줄로 쌓인다 (V1)', () => {
  const events = [
    event('step.start', { step: 0, label: '화면 보며 하기' }),
    event('l2.turn', { step: 0, say: '대화창 열기' }),
    event('l2.turn', { step: 0 }),
    event('l2.turn', { step: 0, say: '글 쓰기' }),
  ];
  assert.deepEqual(new ScriptSteps(row('running'), events).lines, [
    { label: '화면 보며 하기', state: 'done' },
    { label: '대화창 열기', state: 'done' },
    { label: '글 쓰기', state: 'run' },
  ]);
  const failed = [...events, event('step.fail', { step: 0 })];
  assert.equal(new ScriptSteps(row('failed'), failed).lines.at(-1)?.state, 'fail');
});
