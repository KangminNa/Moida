import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HookHold } from './hook-hold.policy';
import type { HookToolRule } from './hook-rules.policy';

// 저장소 파일의 규칙은 더하기 · 조이기만 저절로 (원칙 7, 2026-12-25)

const block: HookToolRule = { tool: 'web_fetch', action: 'block', reason: '밖을 읽지 않는다' };
const ask: HookToolRule = {
  tool: 'code_*',
  match: { repo: 'app', branch: 'main' },
  action: 'ask',
  reason: '',
};

test('더하기 · 조이기 · 까닭 고치기는 남길 것이 없다', () => {
  assert.deepEqual(HookHold.held([], [block]), []);
  assert.deepEqual(HookHold.held([ask], [{ ...ask, action: 'block' }]), []);
  assert.deepEqual(HookHold.held([block], [{ ...block, reason: '다른 까닭' }]), []);
  const turned = { ...ask, match: { branch: 'main', repo: 'app' } };
  assert.deepEqual(HookHold.held([ask], [turned]), [], '조건의 키 순서는 상관없다');
});

test('빠지거나 풀리거나 조건이 바뀐 규칙은 남는다', () => {
  assert.deepEqual(HookHold.held([block, ask], [ask]), [block]);
  assert.deepEqual(HookHold.held([block], [{ ...block, action: 'ask' }]), [block]);
  assert.deepEqual(HookHold.held([block], [{ ...block, match: { url: 'x' } }]), [block]);
  assert.deepEqual(HookHold.held([ask, { ...ask, action: 'block' }], []), [
    { ...ask, action: 'block' },
  ]);
});

test('끝없이 쌓이지 않는다', () => {
  const many = Array.from({ length: HookHold.MAX + 1 }, (_, i) => ({ ...block, tool: `t${i}` }));
  assert.throws(() => HookHold.held(many, []), /먼저 정리해 주세요/);
});
