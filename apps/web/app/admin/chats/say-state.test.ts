import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sayStateOf } from './say-state.ts';

const said = (data: Record<string, unknown> | null) => ({ n: 5, data });
const heard = (hear: string, says: number[]) => [{ kind: 'heard' as const, data: { hear, says } }];
const label = (...args: Parameters<typeof sayStateOf>) => sayStateOf(...args)?.label;

test('읽기 전에는 기다림, 그 번호를 읽었다는 소식이 오면 읽음, 읽기 전에 끝났으면 따로 답함', () => {
  const now = said({ hear: 'now', device: null });
  assert.equal(label(now, [], false), '지금 단계가 끝나면 읽어요');
  assert.equal(label(now, heard('read', [4]), false), '지금 단계가 끝나면 읽어요');
  assert.deepEqual(sayStateOf(now, heard('read', [4, 5]), false), {
    label: '읽었어요',
    done: true,
  });
  assert.equal(label(now, heard('left', [5]), true), '따로 답해요');
});

test('시작 전에 한 말은 시작하면 함께. 끝난 회차에 남은 것은 읽은 것', () => {
  const start = said({ hear: 'start', device: null });
  assert.equal(label(start, [], false), '시작하면 함께 읽어요');
  assert.equal(label(start, [], true), '읽었어요');
});

test('도중에 듣지 못하는 AI: 도는 동안만 적고 옛 대화에는 적지 않는다', () => {
  assert.equal(label(said(null), [], false), '따로 답해요');
  assert.equal(sayStateOf(said(null), [], true), null);
});
