import { BaseRequest, type RequestFields } from '../../platform';
import { RunCost } from './run-cost.policy';
import { RunUsage } from './run-usage';

/**
 * report_progress의 run_usage (2026-12-01): 이 실행에서 지금까지 쓴 토큰의 합과 (알면) CLI가 알린 비용.
 * { method, model?, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd? }.
 * 지금까지의 합이라 같은 값을 다시 보내도 같다
 */
export class ReportedRunUsage extends BaseRequest {
  private constructor(readonly usage: RunUsage) {
    super();
  }

  static from(f: RequestFields, raw: unknown): ReportedRunUsage {
    const max = RunUsage.TOKENS_MAX;
    const cost = (raw as Record<string, unknown> | null | undefined)?.cost_usd;
    // 소수(USD)라 정수 칸 읽기 대신 값을 직접 본다
    const micros = typeof cost === 'number' ? RunCost.micros(cost) : null;
    if (cost !== undefined && cost !== null && micros === null)
      f.reject('cost_usd', '0 이상의 USD 값이어야 해요');
    return new ReportedRunUsage(
      RunUsage.reported({
        method: f.text('method', 20),
        model: f.optionalText('model', 120),
        input_tokens: f.optionalInteger('input_tokens', 0, max) ?? 0,
        output_tokens: f.optionalInteger('output_tokens', 0, max) ?? 0,
        cache_read_tokens: f.optionalInteger('cache_read_tokens', 0, max) ?? 0,
        cache_write_tokens: f.optionalInteger('cache_write_tokens', 0, max) ?? 0,
        cost_micros: micros,
      }),
    );
  }
}
