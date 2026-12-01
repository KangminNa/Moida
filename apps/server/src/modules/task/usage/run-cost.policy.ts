import type { AiPriceRow, RunUsageMethod } from '../task.tables';
import type { CostTotal } from './usage.view';

// 비용 계산 (2026-12-01 API 키 · 비용 보기). 돈은 USD의 백만분의 일(micros) 정수로 센다.
// 실행 하나의 비용: CLI가 알려 준 값(Claude Code의 total_cost_usd)이 먼저, 없으면 가격표 × 토큰.
// 가격표는 엔진 · 모델마다 토큰 100만 개의 값이고 처음에는 비어 있다 (관리자가 넣는다). 모델은 가장 길게 맞는 앞부분으로 고른다
// (빈 모델 ''은 그 엔진의 기본값). 가격도 CLI 값도 없는 실행은 비용을 모른다 (unpriced로 센다).
// 구독 로그인의 비용은 실제로 나간 돈이 아니라 "API였다면" 참고값이다 (구독료는 정액). 화면이 둘을 나눠 보인다.

/** 실행 사용량을 모은 한 줄 (같은 엔진 · 모델 · 방식 · CLI 비용이 있는지로 묶은 합) */
export interface CostRow {
  tool: string;
  model: string | null;
  method: RunUsageMethod;
  /** 이 줄의 실행들이 CLI 비용을 알렸는가 (cost_micros가 있음) */
  reported: boolean;
  runs: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  /** CLI가 알린 비용의 합 (reported일 때만) */
  cost_micros: number | null;
}

// biome-ignore lint/complexity/noStaticOnlyClass: 비용 계산 규칙 한 곳
export class RunCost {
  /** 가격표의 단위: 토큰 100만 개 */
  static readonly PER_TOKENS = 1_000_000;

  /** 엔진 · 모델의 가격: 그 엔진의 줄 가운데 모델 이름의 앞부분이 가장 길게 맞는 것 ('' 은 모든 모델) */
  static priceFor(
    prices: readonly Readonly<AiPriceRow>[],
    tool: string,
    model: string | null,
  ): Readonly<AiPriceRow> | null {
    let best: Readonly<AiPriceRow> | null = null;
    for (const p of prices) {
      if (p.tool !== tool || !(model ?? '').startsWith(p.model)) continue;
      if (best === null || p.model.length > best.model.length) best = p;
    }
    return best;
  }

  /** 토큰 × 가격 (micros, 반올림). 가격이 없으면 null */
  static priced(
    row: Omit<CostRow, 'reported' | 'cost_micros'>,
    price: Readonly<AiPriceRow> | null,
  ): number | null {
    if (price === null) return null;
    const sum =
      row.input_tokens * price.input_micros +
      row.output_tokens * price.output_micros +
      row.cache_read_tokens * price.cache_read_micros +
      row.cache_write_tokens * price.cache_write_micros;
    return Math.round(sum / RunCost.PER_TOKENS);
  }

  /** 줄 하나의 비용: CLI 값이 먼저, 없으면 가격표. 모르면 null */
  static of(row: CostRow, prices: readonly Readonly<AiPriceRow>[]): number | null {
    if (row.reported && row.cost_micros !== null) return row.cost_micros;
    return RunCost.priced(row, RunCost.priceFor(prices, row.tool, row.model));
  }

  /** 줄들의 합 */
  static total(rows: readonly CostRow[], prices: readonly Readonly<AiPriceRow>[]): CostTotal {
    const total: CostTotal = { runs: 0, apiKeyMicros: 0, subscriptionMicros: 0, unpricedRuns: 0 };
    for (const row of rows) {
      total.runs += row.runs;
      const micros = RunCost.of(row, prices);
      if (micros === null) total.unpricedRuns += row.runs;
      else if (row.method === 'api_key') total.apiKeyMicros += micros;
      else total.subscriptionMicros += micros;
    }
    return total;
  }

  /** USD 값 (micros → 소수, 화면용) */
  static usd(micros: number): number {
    return micros / RunCost.PER_TOKENS;
  }

  /** 화면 · 입력의 USD 값을 micros로 (음수 · 수가 아니면 null) */
  static micros(usd: number): number | null {
    return Number.isFinite(usd) && usd >= 0 ? Math.round(usd * RunCost.PER_TOKENS) : null;
  }
}
