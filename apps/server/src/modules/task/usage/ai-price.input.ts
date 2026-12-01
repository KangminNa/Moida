import { BaseRequest } from '../../platform';
import { Engines } from '../ai/engines';
import { RunCost } from './run-cost.policy';

/**
 * PUT /api/ai/prices/:tool { model, input, output, cacheRead, cacheWrite }: 토큰 100만 개의 USD.
 * 모델이 ''이면 그 엔진의 모든 모델 (앞부분으로 맞춘다). 같은 엔진 · 모델이 있으면 값을 바꾼다
 */
export class AiPriceInput extends BaseRequest {
  private static readonly FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite'] as const;

  private constructor(
    readonly tool: string,
    readonly model: string,
    /** [입력, 출력, 캐시 읽기, 캐시 쓰기] USD micros */
    readonly prices: readonly [number, number, number, number],
  ) {
    super();
  }

  static from(raw: unknown, tool: string): AiPriceInput {
    const body = (raw ?? {}) as Readonly<Record<string, unknown>>;
    return BaseRequest.read(raw, (f) => {
      if (!Engines.find(tool))
        f.reject('tool', `AI 도구는 ${Engines.names().join(' · ')} 중 하나예요`);
      // 소수(USD)라 정수 칸 읽기 대신 값을 직접 본다
      const [a, b, c, d] = AiPriceInput.FIELDS.map((name) => {
        const value = body[name];
        const micros = typeof value === 'number' ? RunCost.micros(value) : null;
        if (micros === null) f.reject(name, '0 이상의 USD 값이어야 해요');
        return micros ?? 0;
      });
      return new AiPriceInput(tool, (f.optionalText('model', 120) ?? '').trim(), [
        a ?? 0,
        b ?? 0,
        c ?? 0,
        d ?? 0,
      ]);
    });
  }
}

/** DELETE /api/ai/prices/:tool?model= */
export class AiPriceKeyInput extends BaseRequest {
  private constructor(
    readonly tool: string,
    readonly model: string,
  ) {
    super();
  }

  static from(tool: string, model: unknown): AiPriceKeyInput {
    return BaseRequest.read(
      { tool, model: typeof model === 'string' ? model : '' },
      (f) => new AiPriceKeyInput(f.text('tool', 40), (f.optionalText('model', 120) ?? '').trim()),
    );
  }
}
