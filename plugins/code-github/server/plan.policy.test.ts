import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type PlanAt, PlanPolicy, type PullFacts } from './plan.policy';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const seen = (over: Partial<PullFacts> = {}): PullFacts => ({
  open: true,
  headSha: A,
  base: 'main',
  mergeable: true,
  blocking: 0,
  checks: 'success',
  ...over,
});
const LATE = PlanPolicy.SETTLE_MS;
const at = (over: Partial<PlanAt> = {}): PlanAt => ({
  head: A,
  base: 'main',
  headMs: LATE,
  planMs: 1000,
  fixing: false,
  pushing: false,
  ...over,
});
const next = (s: Partial<PullFacts>, a: Partial<PlanAt> = {}) => PlanPolicy.next(seen(s), at(a));

describe('머지 예약 (O6c)', () => {
  test('조건을 다 갖추면 머지, 하나라도 모자라면 기다린다', () => {
    assert.deepEqual(next({}), { merge: true });
    assert.deepEqual(next({ checks: 'pending' }), { wait: 'ci', count: 0 });
    assert.deepEqual(next({ checks: 'failure' }), { wait: 'ci_failed', count: 0 });
    assert.deepEqual(next({ blocking: 2 }), { wait: 'opinions', count: 2 });
    assert.deepEqual(next({ mergeable: null }), { wait: 'checking', count: 0 });
    assert.deepEqual(next({ checks: 'failure' }, { fixing: true }), { wait: 'fixing', count: 0 });
  });

  test('방금 올라온 커밋은 검사가 다 뜰 때까지 2분을 기다린다. CI가 없는 저장소도', () => {
    for (const checks of ['success', 'none'] as const) {
      assert.deepEqual(next({ checks }, { headMs: LATE - 1 }), { wait: 'ci', count: 0 });
      assert.deepEqual(next({ checks }), { merge: true });
    }
    assert.deepEqual(next({ checks: 'failure' }, { headMs: 0 }), { wait: 'ci_failed', count: 0 });
    assert.equal(PlanPolicy.early(new Date()), true);
    assert.equal(PlanPolicy.early(new Date(Date.now() - LATE)), false);
  });

  test('다른 커밋 · 충돌 · 닫힘 · 7일은 취소. 앱이 올리는 중이면 적을 때까지 기다린다', () => {
    assert.deepEqual(next({ headSha: B }), { cancel: 'other_commit' });
    assert.deepEqual(next({ headSha: B }, { fixing: true }), { cancel: 'other_commit' });
    assert.deepEqual(next({ headSha: B }, { fixing: true, pushing: true }), {
      wait: 'fixing',
      count: 0,
    });
    assert.deepEqual(next({ mergeable: false }), { cancel: 'conflict' });
    assert.deepEqual(next({ open: false }), { cancel: 'closed' });
    assert.deepEqual(next({ base: 'develop' }), { cancel: 'other_base' });
    assert.deepEqual(next({}, { planMs: PlanPolicy.MAX_MS + 1 }), { cancel: 'expired' });
  });

  test('예약은 Moda가 이어 올린 커밋까지만 간다', () => {
    const fix = (head_sha: string, pushed_sha: string | null) => ({ head_sha, pushed_sha });
    assert.equal(PlanPolicy.reached(A, []), A);
    assert.equal(PlanPolicy.reached(A, [fix(A, B), fix(B, C)]), C);
    assert.equal(PlanPolicy.reached(A, [fix(B, C)]), A, '사이에 다른 커밋(B)이 끼었다');
    assert.equal(PlanPolicy.reached(A, [fix(A, null)]), A);
  });

  test('머지하기 바로 전에 바뀌었으면 돌아간다', () => {
    assert.equal(PlanPolicy.still(seen(), A, 'main'), true);
    assert.equal(PlanPolicy.still(seen({ checks: 'none', mergeable: null }), A, 'main'), true);
    assert.equal(PlanPolicy.still(seen({ open: false, headSha: B }), A, 'main'), true);
    for (const changed of [
      { headSha: B },
      { base: 'develop' },
      { blocking: 1 },
      { mergeable: false },
      { checks: 'failure' as const },
      { checks: 'pending' as const },
    ])
      assert.equal(PlanPolicy.still(seen(changed), A, 'main'), false, JSON.stringify(changed));
  });
});
