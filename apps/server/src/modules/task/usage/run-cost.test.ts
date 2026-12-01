import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { AiPriceRow } from '../task.tables';
import { type CostRow, RunCost } from './run-cost.policy';

const price = (tool: string, model: string, input: number, output: number): AiPriceRow => ({
  id: `${tool}-${model}`,
  space_id: 's',
  tool,
  model,
  input_micros: input,
  output_micros: output,
  cache_read_micros: 0,
  cache_write_micros: 0,
  version: 1,
  created_at: new Date(0),
});

const row = (over: Partial<CostRow>): CostRow => ({
  tool: 'claude',
  model: 'claude-sonnet-4-5',
  method: 'api_key',
  reported: false,
  runs: 1,
  input_tokens: 0,
  output_tokens: 0,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  cost_micros: null,
  ...over,
});

describe('비용 계산 (2026-12-01)', () => {
  test('모델은 가장 길게 맞는 앞부분, 빈 모델은 그 엔진의 기본값, 다른 엔진은 고르지 않는다', () => {
    const prices = [
      price('claude', '', 1, 1),
      price('claude', 'claude-sonnet', 2, 2),
      price('codex', '', 9, 9),
    ];
    assert.equal(RunCost.priceFor(prices, 'claude', 'claude-sonnet-4-5')?.model, 'claude-sonnet');
    assert.equal(RunCost.priceFor(prices, 'claude', 'claude-opus-4-1')?.model, '');
    assert.equal(RunCost.priceFor(prices, 'claude', null)?.model, '');
    assert.equal(RunCost.priceFor(prices, 'gemini', 'x'), null);
  });

  test('토큰 × 가격 (100만 개 단위, micros), 가격이 없으면 모른다', () => {
    // 입력 $3 · 출력 $15 (100만 개): 입력 2,000 · 출력 1,000 → $0.006 + $0.015
    const p = { ...price('claude', '', 3_000_000, 15_000_000), cache_read_micros: 300_000 };
    const cost = RunCost.priced(
      row({ input_tokens: 2_000, output_tokens: 1_000, cache_read_tokens: 10_000 }),
      p,
    );
    assert.equal(cost, 6_000 + 15_000 + 3_000);
    assert.equal(RunCost.priced(row({ input_tokens: 5 }), null), null);
  });

  test('CLI가 알린 비용이 가격표보다 먼저다', () => {
    const prices = [price('claude', '', 3_000_000, 15_000_000)];
    assert.equal(
      RunCost.of(row({ reported: true, cost_micros: 42, input_tokens: 1_000_000 }), prices),
      42,
    );
  });

  test('합은 API 키 · 구독(참고) · 비용을 모르는 실행으로 나눈다', () => {
    const prices = [price('claude', '', 1_000_000, 0)];
    const total = RunCost.total(
      [
        row({ method: 'api_key', input_tokens: 2_000_000 }),
        row({ method: 'subscription', reported: true, cost_micros: 500_000, runs: 2 }),
        row({ tool: 'codex', method: 'api_key', input_tokens: 9, runs: 3 }),
      ],
      prices,
    );
    assert.deepEqual(total, {
      runs: 6,
      apiKeyMicros: 2_000_000,
      subscriptionMicros: 500_000,
      unpricedRuns: 3,
    });
  });

  test('USD ↔ micros: 음수 · 수가 아니면 받지 않는다', () => {
    assert.equal(RunCost.micros(0.0123), 12_300);
    assert.equal(RunCost.micros(-1), null);
    assert.equal(RunCost.micros(Number.NaN), null);
    assert.equal(RunCost.usd(1_500_000), 1.5);
  });
});
