import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HookTighten } from './hook-tighten.policy';

// 훅은 조이기만 Moda가 정한다 (원칙 7, 2026-12-09)

const ask = { tool: 'merge_*', action: 'ask', reason: '머지는 사람이' };
const block = {
  tool: 'repo_create',
  match: { private: 'false' },
  action: 'block',
  reason: '공개 저장소',
};
const hooks = (before: unknown, after: unknown, field = 'before_tool') => ({
  setting: 'hooks',
  changes: [{ field, before, after, grant: false }],
});

test('규칙을 더하거나 ask를 block으로 바꾸면 조이기다', () => {
  assert.equal(HookTighten.only(hooks([], [ask])), true);
  assert.equal(HookTighten.only(hooks([ask], [ask, block])), true);
  assert.equal(HookTighten.only(hooks([ask], [{ ...ask, action: 'block' }])), true);
  assert.equal(
    HookTighten.only(hooks([block], [{ ...block, match: { private: 'false' } }])),
    true,
    '조건의 키 순서는 상관없다',
  );
});

test('빼거나 풀거나 조건을 바꾸면 사람이 정한다', () => {
  assert.equal(HookTighten.only(hooks([ask, block], [ask])), false, '빼기');
  assert.equal(
    HookTighten.only(hooks([block], [{ ...block, action: 'ask' }])),
    false,
    'block → ask',
  );
  assert.equal(
    HookTighten.only(hooks([block], [{ ...block, match: { private: 'true' } }])),
    false,
    '조건 바꾸기',
  );
  assert.equal(HookTighten.only(hooks([], [])), true, '그대로는 조이기에 든다 (바뀌는 것이 없다)');
});

test('명령 · 다른 설정 · 빈 바꾸기는 늘 사람', () => {
  assert.equal(HookTighten.only(hooks([], ['pnpm test'], 'before_finish')), false);
  assert.equal(HookTighten.only({ setting: 'hooks', changes: [] }), false);
  assert.equal(HookTighten.only({ ...hooks([], [ask]), setting: 'agents' }), false);
  assert.equal(HookTighten.only(null), false);
});
