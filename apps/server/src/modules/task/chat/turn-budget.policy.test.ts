import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RuleViolation } from '../../platform';
import { TurnBudget } from './turn-budget.policy';

// 요청 예산 (2026-12-08). DB 없이 돈다.

describe('요청 예산 (TurnBudget)', () => {
  const limits = TurnBudget.DEFAULT;

  test('가장 많이 쓴 칸의 몫으로 알리고, 하나라도 다 쓰면 멈춘다', () => {
    assert.equal(TurnBudget.next({ minutes: 10, tokens: 1000, runs: 1 }, limits), null);
    assert.deepEqual(TurnBudget.next({ minutes: 100, tokens: 1000, runs: 1 }, limits), {
      warn: 83,
    });
    assert.deepEqual(TurnBudget.next({ minutes: 5, tokens: 1000, runs: 40 }, limits), {
      stop: '실행 40/40번',
    });
    assert.equal(TurnBudget.over({ minutes: 121.5, tokens: 0, runs: 0 }, limits), '시간 121/120분');
  });

  test('넘은 요청에서는 맡기지 않고, 칸의 값은 범위 안의 정수만', () => {
    assert.throws(
      () => TurnBudget.assertLeft({ minutes: 0, tokens: 2_000_000, runs: 0 }, limits),
      RuleViolation,
    );
    TurnBudget.assertLeft({ minutes: 0, tokens: 0, runs: 0 }, limits);
    assert.equal(TurnBudget.check('minutes', 720), 720);
    assert.throws(() => TurnBudget.check('minutes', 5), RuleViolation);
    assert.throws(() => TurnBudget.check('runs', 4.5), RuleViolation);
  });

  test('맡을 러너가 없는 까닭은 일의 종류마다', () => {
    assert.equal(TurnBudget.stuckLine('code'), '맡을 러너가 없어요: 코드 칸이 꺼져 있어요');
    assert.match(TurnBudget.stuckLine('browse'), /서버 브라우저/);
    assert.match(TurnBudget.stuckLine('general'), /러너가 없어요/);
  });
});
