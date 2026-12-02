import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RuleViolation } from '../../platform';
import { TaskEngine } from './task-engine.policy';

// 대표가 엔진을 고른다 (2026-11-28): 일에 고른 엔진 · 맡길 때의 검사 · 검토를 돌릴 다른 엔진
describe('TaskEngine', () => {
  test('고른 엔진이 있으면 그것, 없으면 에이전트의 도구', () => {
    assert.equal(TaskEngine.chosen({ runtime: { tool: 'gemini' } }), 'gemini');
    assert.equal(TaskEngine.chosen({ runtime: { model: 'haiku' } }), null);
    assert.equal(TaskEngine.chosen({ runtime: { tool: '' } }), null);
    assert.equal(TaskEngine.chosen(null), null);
    assert.equal(TaskEngine.effective({ runtime: { tool: 'codex' } }, 'claude'), 'codex');
    assert.equal(TaskEngine.effective({}, 'claude'), 'claude');
    assert.equal(TaskEngine.swapped({ runtime: { tool: 'codex' } }, 'claude'), true);
    assert.equal(TaskEngine.swapped({ runtime: { tool: 'claude' } }, 'claude'), false);
  });

  test('맡길 때: 모르는 엔진은 거절, 에이전트의 도구와 같거나 고르지 않으면 적지 않는다', () => {
    assert.equal(TaskEngine.forSubtask('gemini', 'claude'), 'gemini');
    assert.equal(TaskEngine.forSubtask('claude', 'claude'), null);
    assert.equal(TaskEngine.forSubtask(null, 'claude'), null);
    assert.throws(() => TaskEngine.forSubtask('copilot', 'claude'), RuleViolation);
  });

  test('돌릴 러너가 없는 엔진을 고르면 거절 (쓸 수 있는 엔진을 알려 준다)', () => {
    TaskEngine.assertLive([null, 'codex'], ['claude', 'codex']);
    assert.throws(
      () => TaskEngine.assertLive(['gemini'], ['claude']),
      /지금 gemini로 일할 러너가 없어요 \(쓸 수 있는 엔진: claude\)/,
    );
    assert.throws(() => TaskEngine.assertLive(['codex'], []), /쓸 수 있는 엔진: 없음/);
  });

  test('검토 · 검증은 만든 쪽과 다른, 지금 돌릴 수 있는 엔진 (목록의 순서로)', () => {
    assert.equal(TaskEngine.other('claude', ['claude', 'codex', 'gemini']), 'codex');
    assert.equal(TaskEngine.other('codex', ['codex', 'gemini']), 'gemini');
    assert.equal(TaskEngine.other('claude', ['claude']), null);
  });

  test('닿았다고 보는 시간은 10분', () => {
    const now = new Date('2026-11-28T12:00:00Z');
    assert.equal(TaskEngine.liveSince(now).toISOString(), '2026-11-28T11:50:00.000Z');
  });
});
