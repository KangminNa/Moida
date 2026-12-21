import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PlanScore } from './plan-score';

const NOW = Date.parse('2026-12-21T00:00:00Z');
const base = { terms: {}, endAt: NOW, sameCwd: false, state: null } as const;

test('IDF: 모든 세션에 있는 대상은 드문 대상보다 낮다, 세션 하나면 1', () => {
  assert.equal(PlanScore.idf(1, 1), 1);
  assert.equal(PlanScore.idf(100, 1), 1);
  assert.ok(PlanScore.idf(100, 100) < 0.2);
  const rare = PlanScore.of(
    { ...base, targets: [{ kind: 'file', key: 'a.ts', df: 1, exact: true }] },
    100,
    NOW,
  );
  const common = PlanScore.of(
    { ...base, targets: [{ kind: 'file', key: 'package.json', df: 90, exact: true }] },
    100,
    NOW,
  );
  assert.ok(rare.score > common.score + 3);
  assert.deepEqual(rare.why, ['file:a.ts ×1.0', '최근']);
});

test('command는 무게 0.3, 낱말에서 맞은 열쇠는 3', () => {
  const run = PlanScore.of(
    { ...base, endAt: null, targets: [{ kind: 'command', key: 'git push', df: 1, exact: true }] },
    10,
    NOW,
  );
  assert.ok(Math.abs(run.score - (5 * 0.3 + 2 * 0.5 ** (365 / 14))) < 1e-9);
  const loose = PlanScore.of(
    { ...base, endAt: null, targets: [{ kind: 'file', key: 'a.ts', df: 1, exact: false }] },
    1,
    NOW,
  );
  assert.ok(Math.abs(loose.score - (3 + 2 * 0.5 ** (365 / 14))) < 1e-9);
});

test('최근 · 같은 cwd · 해결됨 · 낱말', () => {
  const s = PlanScore.of(
    {
      targets: [],
      terms: { 판정: 2 },
      endAt: NOW - 14 * 86_400_000,
      sameCwd: true,
      state: 'resolved',
    },
    5,
    NOW,
  );
  assert.ok(Math.abs(s.score - (Math.log(3) + 1 + 2 + 1)) < 1e-9);
  assert.deepEqual(s.why, ['낱말 2', '최근', '같은 cwd', '해결됨']);
});

test('cap: 위 TOP개, 세션마다 3개', () => {
  const all = Array.from({ length: 10 }, (_, i) => ({
    sessionKey: i < 6 ? 'a' : `b${i}`,
    score: 10 - i,
  }));
  const { picks, more } = PlanScore.cap(all, 5, 3);
  assert.deepEqual(
    picks.map((p) => p.score),
    [10, 9, 8, 4, 3],
  );
  assert.equal(more, 5);
});
