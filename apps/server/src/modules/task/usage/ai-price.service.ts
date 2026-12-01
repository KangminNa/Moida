import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, NotFound } from '../../platform';
import { AiPrice } from './ai-price';
import type { AiPriceInput, AiPriceKeyInput } from './ai-price.input';
import { AiPriceRepository } from './ai-price.repository';

// 가격표 쓰기 (2026-12-01 비용 보기). 관리자만. 엔진 · 모델마다 한 줄이라 같은 열쇠면 값을 바꾼다
@Injectable()
export class AiPriceService extends BaseService {
  async save(actor: Actor, req: AiPriceInput): Promise<AiPrice> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const prices = new AiPriceRepository(tx);
      const found = await prices.lockFor(spaceId, req.tool, req.model);
      found?.reprice(req.prices);
      const price = found ?? AiPrice.open(spaceId, req.tool, req.model, req.prices);
      await prices.save(price);
      return price;
    });
  }

  async remove(actor: Actor, req: AiPriceKeyInput): Promise<void> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const prices = new AiPriceRepository(tx);
      const found = await prices.lockFor(spaceId, req.tool, req.model);
      if (!found) throw new NotFound('가격을 찾을 수 없어요');
      await prices.remove(found);
    });
  }
}
