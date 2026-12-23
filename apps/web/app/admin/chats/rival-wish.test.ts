import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstRivals, nextRival, rivalProblem } from './rival-wish.ts';

const ENGINES = [
  { name: 'claude', tiers: {} },
  { name: 'codex', tiers: {} },
];

test('처음 고르기는 지금 엔진과 다른 엔진, 엔진이 하나면 다른 등급', () => {
  assert.deepEqual(
    firstRivals(ENGINES, 'codex').map((r) => r.engine),
    ['codex', 'claude'],
  );
  const alone = firstRivals(ENGINES.slice(0, 1), null);
  assert.equal(rivalProblem(alone), null);
});

test('더한 후보는 겹치지 않고, 겹치거나 모자라면 까닭을 알린다', () => {
  const rows = firstRivals(ENGINES, 'claude');
  assert.equal(rivalProblem([...rows, nextRival(rows, ENGINES)]), null);
  assert.match(rivalProblem([...rows, { engine: 'claude', model: '' }]) ?? '', /같은 후보/);
  assert.match(rivalProblem(rows.slice(0, 1)) ?? '', /2개 이상/);
});
