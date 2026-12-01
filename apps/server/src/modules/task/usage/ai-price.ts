import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { AiPriceNew, AiPriceRow } from '../task.tables';
import { AiPriceView } from './usage.view';

// 가격표 한 줄 (2026-12-01 비용 보기): 엔진 · 모델마다 토큰 100만 개의 값 (USD micros). 관리자가 넣고 고친다.
// 처음에는 비어 있다: 회사의 가격을 코드에 적어 두지 않는다 (바뀌고, 틀린 값이 실제 비용처럼 보이면 안 된다).
// 모델 ''은 그 엔진의 모든 모델, 그 밖은 모델 이름의 앞부분 (claude-sonnet → claude-sonnet-4-5…, RunCost.priceFor)
export class AiPrice extends TableEntity<AiPriceRow, AiPriceNew> {
  /** 토큰 100만 개에 $10,000까지 (잘못 넣은 단위를 막는다) */
  static readonly MICROS_MAX = 10_000_000_000;

  static open(
    spaceId: string,
    tool: string,
    model: string,
    prices: readonly [number, number, number, number],
  ): AiPrice {
    return new AiPrice(
      { id: BaseEntity.newId(), space_id: spaceId, tool, model, ...AiPrice.columns(prices) },
      true,
    );
  }

  static restore(row: AiPriceRow): AiPrice {
    return new AiPrice(row);
  }

  /** 값을 바꾼다: [입력, 출력, 캐시 읽기, 캐시 쓰기] */
  reprice(prices: readonly [number, number, number, number]): void {
    const c = AiPrice.columns(prices);
    this.put('input_micros', c.input_micros);
    this.put('output_micros', c.output_micros);
    this.put('cache_read_micros', c.cache_read_micros);
    this.put('cache_write_micros', c.cache_write_micros);
  }

  view(): AiPriceView {
    return new AiPriceView(this.row);
  }

  private static columns(prices: readonly [number, number, number, number]) {
    for (const v of prices)
      if (!Number.isInteger(v) || v < 0 || v > AiPrice.MICROS_MAX)
        throw new RuleViolation('가격은 토큰 100만 개에 0 ~ $10,000이에요');
    const [input, output, cacheRead, cacheWrite] = prices;
    return {
      input_micros: input,
      output_micros: output,
      cache_read_micros: cacheRead,
      cache_write_micros: cacheWrite,
    };
  }
}
