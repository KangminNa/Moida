import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { costLine, priceOf, usd } from './cost.ts';

describe('비용 글자 (2026-12-01)', () => {
  test('1센트 넘으면 둘째 자리까지, 아래면 유효 숫자 둘', () => {
    assert.equal(usd(0), '$0');
    assert.equal(usd(2), '$2.00');
    assert.equal(usd(12.345), '$12.35');
    assert.equal(usd(0.0042), '$0.0042');
  });

  test('API 키 · 구독(참고) · 가격 모름을 나눠 적는다', () => {
    assert.equal(
      costLine({ apiKeyUsd: 2, subscriptionUsd: 0.5, unpricedRuns: 3, runs: 9 }),
      'API 키 $2.00 · 구독(참고) $0.50 · 가격 모름 3회',
    );
    assert.equal(
      costLine({ apiKeyUsd: 0, subscriptionUsd: 0, unpricedRuns: 0, runs: 0 }),
      '기록 없음',
    );
    assert.equal(costLine({ apiKeyUsd: 0, subscriptionUsd: 0, unpricedRuns: 0, runs: 2 }), '$0');
  });

  test('가격 칸: 비었거나 음수 · 글자면 받지 않는다', () => {
    assert.equal(priceOf(' 3.75 '), 3.75);
    assert.equal(priceOf('0'), 0);
    assert.equal(priceOf(''), null);
    assert.equal(priceOf('-1'), null);
    assert.equal(priceOf('abc'), null);
  });
});
