import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, StaleVersion } from '../../platform';
import type { QuotaInput } from './quota.input';
import { QuotaRepository } from './quota.repository';
import type { QuotaView } from './quota.view';

// 횟수 설정 쓰기 (관리자만, docs/검색.md 13b): 무료 · 주마다 · 공간 하루 새 글. 처음 저장은 version 0
@Injectable()
export class QuotaService extends BaseService {
  update(actor: Actor, req: QuotaInput): Promise<QuotaView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new QuotaRepository(tx);
      const quota = await repo.forSpace(spaceId, new Date());
      if (quota.seenVersion !== req.version)
        throw new StaleVersion('다른 곳에서 먼저 바뀌었어요. 새로 불러온 뒤 다시 해 주세요');
      quota.change(req, new Date());
      await repo.save(quota);
      return quota.view();
    });
  }
}
