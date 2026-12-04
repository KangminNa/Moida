import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RuleViolation } from '../../platform';
import { HookRules, type SourcedRule } from './hook-rules.policy';

// 에이전트 훅의 선언 검사 · before_tool 판단 (docs/운영.md D28 · 13.5 P5)

test('선언: 빈 지점은 빼고, 명령 · 규칙은 한도와 모양을 본다', () => {
  assert.deepEqual(
    HookRules.parse({
      on_start: { note: ' 공개 API는 바꾸지 않는다 ', run: [' make db '] },
      before_tool: [{ tool: 'merge_*', action: 'ask', reason: '머지는 사람이' }],
      after_change: [],
      before_finish: ['pnpm test'],
    }),
    {
      on_start: { note: '공개 API는 바꾸지 않는다', run: ['make db'] },
      before_tool: [{ tool: 'merge_*', action: 'ask', reason: '머지는 사람이' }],
      before_finish: ['pnpm test'],
    },
  );
  assert.deepEqual(HookRules.parse({}), {});

  for (const bad of [
    [],
    { on_finish: ['x'] },
    { on_start: ['x'] },
    { after_change: ['a\nb'] },
    { after_change: [''] },
    { before_finish: Array.from({ length: 9 }, () => 'x') },
    { before_finish: ['x'.repeat(301)] },
    { before_tool: [{ tool: 'Bad Name', action: 'block' }] },
    { before_tool: [{ tool: 'project', action: 'deny' }] },
    { before_tool: [{ tool: 'project', action: 'block', match: { id: 3 } }] },
    { before_tool: Array.from({ length: 21 }, () => ({ tool: 'x', action: 'block' })) },
  ])
    assert.throws(() => HookRules.parse(bad), RuleViolation, JSON.stringify(bad).slice(0, 60));
});

test('판단: 이름(끝의 *) · 입력 글 조건, 막기가 먼저, 일을 굴리는 도구는 막지 않는다', () => {
  const rule = (tool: string, action: 'block' | 'ask', match?: Record<string, string>) =>
    ({
      source: 'project',
      rule: { tool, action, reason: '', ...(match ? { match } : {}) },
    }) as SourcedRule;
  const rules = [rule('merge_*', 'ask'), rule('merge_pull', 'block', { branch: 'MAIN' })];

  assert.equal(HookRules.match(rules, 'merge_pull', { branch: 'feat' })?.rule.action, 'ask');
  assert.equal(HookRules.match(rules, 'merge_pull', { branch: 'main' })?.rule.action, 'block');
  assert.equal(HookRules.match(rules, 'project', {}), null);
  assert.equal(HookRules.match([rule('submit_*', 'block')], 'submit_result', {}), null);
  assert.equal(HookRules.match([rule('send', 'block', { to: 'x' })], 'send', {}), null);
  assert.equal(
    HookRules.match([rule('send', 'block', { body: '"a"' })], 'send', { body: { k: 'a' } })?.rule
      .action,
    'block',
    '글이 아닌 값은 JSON으로 본다',
  );
});

test('승인받은 호출의 값: 키 순서와 상관없고, 도구나 입력이 다르면 다르다', () => {
  const a = HookRules.digest('send', { to: 'x', body: { b: 1, a: 2 } });
  assert.equal(a, HookRules.digest('send', { body: { a: 2, b: 1 }, to: 'x' }));
  assert.notEqual(a, HookRules.digest('send', { to: 'y', body: { a: 2, b: 1 } }));
  assert.notEqual(a, HookRules.digest('post', { to: 'x', body: { a: 2, b: 1 } }));
});
