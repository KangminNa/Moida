import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ClaudeStream } from './claude-stream';
import { CodexStream } from './codex-stream';
import { RunUsage, UsageMeter } from './run-usage';

// 쪼갠 사용량 (2026-12-01 비용 보기): 러너가 report_progress의 run_usage로 지금까지의 합을 보낸다

describe('쪼갠 사용량', () => {
  test('같은 메시지는 가장 큰 값만, CLI 합계가 오면 그것이 이긴다', () => {
    const meter = new UsageMeter();
    meter.message('m1', new RunUsage(10, 5, 0, 0, null, null));
    meter.message('m1', new RunUsage(10, 20, 0, 0, null, null));
    meter.message('m2', new RunUsage(1, 1, 100, 3, null, null));
    assert.deepEqual(meter.usage.toJSON('api_key'), {
      method: 'api_key',
      input_tokens: 11,
      output_tokens: 21,
      cache_read_tokens: 100,
      cache_write_tokens: 3,
    });
    meter.settle(new RunUsage(50, 60, 70, 80, 0.0123, null));
    assert.equal((meter.usage.toJSON('subscription') as { cost_usd: number }).cost_usd, 0.0123);
  });

  test('두 번 띄운 실행은 더하고, 한쪽이라도 비용을 모르면 비용은 보내지 않는다', () => {
    const a = new RunUsage(1, 2, 3, 4, 0.5, 'opus');
    const b = new RunUsage(1, 1, 1, 1, null, null);
    const sum = a.plus(b).toJSON('subscription') as Record<string, unknown>;
    assert.equal(sum.input_tokens, 2);
    assert.equal(sum.cost_usd, undefined);
    assert.equal(sum.model, 'opus');
    assert.equal(a.plus(new RunUsage(1, 0, 0, 0, 0.25, null)).costUsd, 0.75);
    assert.equal(RunUsage.NONE.empty, true);
  });

  test('Claude: result의 modelUsage(하위 에이전트 포함)와 total_cost_usd', () => {
    const stream = new ClaudeStream();
    stream.read(
      JSON.stringify({
        type: 'assistant',
        message: {
          id: 'm',
          model: 'claude-sonnet-4-5',
          usage: { input_tokens: 3, output_tokens: 4 },
          content: [],
        },
      }),
    );
    stream.read(
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        result: '끝',
        total_cost_usd: 0.42,
        modelUsage: {
          a: {
            inputTokens: 10,
            outputTokens: 20,
            cacheReadInputTokens: 30,
            cacheCreationInputTokens: 40,
          },
          b: {
            inputTokens: 1,
            outputTokens: 2,
            cacheReadInputTokens: 3,
            cacheCreationInputTokens: 4,
          },
        },
      }),
    );
    const u = stream.usage;
    assert.deepEqual(
      [u.input, u.output, u.cacheRead, u.cacheWrite, u.costUsd],
      [11, 22, 33, 44, 0.42],
    );
  });

  test('Codex: 차례마다 온 usage를 더하고, 캐시 읽기는 입력에서 뺀다 (비용은 모른다)', () => {
    const stream = new CodexStream();
    const turn = (input: number, cached: number, output: number) =>
      stream.read(
        JSON.stringify({
          type: 'turn.completed',
          usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output },
        }),
      );
    turn(100, 40, 10);
    turn(50, 0, 5);
    const u = stream.usage;
    assert.deepEqual([u.input, u.cacheRead, u.output, u.costUsd], [110, 40, 15, null]);
  });
});
