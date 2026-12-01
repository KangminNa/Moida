import { TableRepository } from '../../platform';
import { aiPrices } from '../task.schema';
import type { AiPriceRow } from '../task.tables';
import { AiPrice } from './ai-price';

// task.ai_prices ↔ AiPrice. 공간 · 엔진 · 모델마다 한 줄 (UNIQUE)
export class AiPriceRepository extends TableRepository<AiPriceRow, AiPrice> {
  protected readonly table = aiPrices;
  protected readonly noun = '가격';

  protected toEntity(row: AiPriceRow): AiPrice {
    return AiPrice.restore(row);
  }

  /** 공간의 가격표 줄 (엔진 · 모델 순). 비용 계산은 행으로 쓴다 (RunCost) */
  rowsOf(spaceId: string): Promise<AiPriceRow[]> {
    return this.sql<AiPriceRow[]>`
      SELECT * FROM task.ai_prices WHERE space_id = ${spaceId} ORDER BY tool, model`;
  }

  /** 엔진 · 모델의 한 줄을 잠근다. 없으면 null */
  lockFor(spaceId: string, tool: string, model: string): Promise<AiPrice | null> {
    return this.findOne({ space_id: spaceId, tool, model }, { lock: true });
  }

  /** 한 줄을 지운다 (가격표는 기록이 아니라 지금 쓰는 값이다) */
  async remove(price: AiPrice): Promise<void> {
    await this.sql`DELETE FROM task.ai_prices WHERE id = ${price.id}`;
  }
}
