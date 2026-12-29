import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppCommands } from '../app-commands';
import { AppMessage } from '../app-message';
import { type JobPress, pressJob } from './job-press';

// 화면에서 온 말은 모양을 본 뒤에만 쓴다 (docs/허브.md 8d장)

const ID = '0193e000-0000-7000-8000-000000000001';
const TASK = '0193e000-0000-7000-8000-000000000002';

function press(msg: object): JobPress | undefined {
  const got: JobPress[] = [];
  const commands = { job: (p: JobPress) => got.push(p) } as unknown as AppCommands;
  const read = AppMessage.read(JSON.stringify({ type: 'job', ...msg }));
  if (read) pressJob(read, commands);
  return got[0];
}

test('후보: 셋까지만 받고, 모양이 틀리면 하나에게 맡기는 것으로 바꾸지 않고 버린다', () => {
  const send = (rivals?: unknown) =>
    press({ do: 'send', text: '고쳐줘', kind: 'code', folder: '/a', copy: true, rivals });
  const two = [
    { engine: 'claude', model: '' },
    { engine: 'codex', model: '' },
  ];
  const place = (p?: JobPress) => (p?.do === 'send' ? p.place : null);
  assert.deepEqual(place(send(two)), { kind: 'code', folder: '/a', copy: true, rivals: two });
  assert.deepEqual(place(send())?.rivals, []);
  assert.equal(send([...two, ...two]), undefined);
  assert.equal(send([{ engine: 'claude' }, null]), undefined);
  assert.equal(send('claude'), undefined);
});

test('고르기: 후보 하나이거나 모두 쓰지 않기를 밝힌 것만', () => {
  const pick = (more: object) => press({ do: 'pick', chatId: ID, turn: 1, version: 2, ...more });
  const base = { do: 'pick', chatId: ID, turn: 1, version: 2 };
  assert.deepEqual(pick({ taskId: TASK }), { ...base, taskId: TASK });
  assert.deepEqual(pick({ none: true }), { ...base, taskId: null });
  assert.equal(pick({}), undefined);
  assert.equal(pick({ taskId: '이상한 값' }), undefined);
  assert.equal(pick({ taskId: TASK, none: true }), undefined);
  assert.equal(pick({ taskId: TASK, version: '2' }), undefined);
});
