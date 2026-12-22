import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SessionBudget } from './session-budget';

test('예산 올리기 제안: 계획 20개 · 모자란 계획 30%부터, 끝 단계면 없음', () => {
  assert.equal(SessionBudget.suggest('chat', 4000, 19, 19), null);
  assert.equal(SessionBudget.suggest('chat', 4000, 20, 5), null);
  assert.equal(SessionBudget.suggest('chat', 4000, 20, 6), 5000);
  assert.equal(SessionBudget.suggest('code', 6500, 20, 20), 8000);
  assert.equal(SessionBudget.suggest('chat', 6000, 50, 50), null);
  assert.equal(SessionBudget.suggest('chat', 4000, 0, 0), null);
});
