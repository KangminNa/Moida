import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PushReply } from '@moida/transcript';
import { HubOptions, type OptionsView } from './hub-options';

// 고를 수 있는 모델 (docs/허브.md 5d-9장): 옛 서버와 잠깐 못 읽은 것을 가른다

const CHAT = '0193e000-0000-7000-8000-0000000000a1';

test('서버의 것을 그대로 알리고, 도구가 없는 서버만 옛 서버로 본다', async () => {
  const told: OptionsView[] = [];
  const asked: unknown[] = [];
  const answers: (PushReply | Error)[] = [
    { value: { models: [] } },
    { refused: { code: 'forbidden', message: '없는 도구예요', scope: 'tool' } },
    { refused: { code: 'not_found', message: '찾을 수 없는 대화예요' } },
    new Error('끊김'),
  ];
  const call = async (_: string, args: object) => {
    asked.push(args);
    const next = answers.shift() as PushReply | Error;
    if (next instanceof Error) throw next;
    return next;
  };
  let on = true;
  const options = new HubOptions(
    { call },
    () => on,
    (v) => told.push(v),
  );
  await options.read(CHAT);
  for (let i = 0; i < 3; i++) await options.read(null);
  on = false;
  await options.read(null);
  assert.deepEqual(asked, [{ chat_id: CHAT }, {}, {}, {}]);
  assert.deepEqual(
    told.map((v) => [v.old, v.got === null]),
    [
      [false, false],
      [true, true],
      [false, true],
      [false, true],
    ],
  );
});
