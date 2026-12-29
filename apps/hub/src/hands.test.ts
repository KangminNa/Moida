import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type HandDriver, Hands, type VerbContext } from './hands';
import type { Hand } from './permits';

// 앱 화면의 그림은 지금 움직이는 손의 것 (첫 손이 아니라)

function fake(name: Hand, image: string | null): HandDriver {
  return {
    name,
    verbs: {
      go: { mode: 'read', target: () => null, confirm: () => false, run: async () => 'ok' },
    },
    matches: async () => false,
    glance: async () => '',
    ...(image === null ? {} : { thumb: async () => image }),
  } as unknown as HandDriver;
}

const ctx = { scriptId: 's' } as VerbContext;

test('thumb: 움직인 손의 그림, 그림이 없는 손이면 없음, 끝나면 첫 손으로', async () => {
  const hands = new Hands([fake('browser', 'B'), fake('files', null), fake('desktop', 'D')]);
  assert.equal(await hands.thumb(), 'B');
  await hands.verb('desktop', 'go')?.run({}, ctx);
  assert.equal(await hands.thumb(), 'D');
  await hands.verb('files', 'go')?.run({}, ctx);
  assert.equal(await hands.thumb(), null);
  hands.settle('s');
  assert.equal(await hands.thumb(), 'B');
});
