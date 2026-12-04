import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, NotFound } from '../../platform';
import { ClickRepository } from './click.repository';
import type { ClickInput } from './search.input';

// 출처 링크 (docs/검색.md 6.3 · 13c): GET api/search/go/<검색>/<카드> → 그 카드의 https 주소로 302.
// 누구나 연다(메일 링크도 이 길). 그 검색의 모집단에 든 카드가 아니면 404 (아무 주소로나 보내는 길이 되지 않게).
// (검색, 카드)마다 처음 누름만 세고 누른 사람은 남기지 않는다
@Injectable()
export class ClickService extends BaseService {
  async go(_actor: Actor, req: ClickInput): Promise<string> {
    return this.transaction(async (tx) => {
      const clicks = new ClickRepository(tx);
      const target = await clicks.target(req.queryId, req.cardId);
      if (!target) throw new NotFound('검색 결과에 없는 카드예요');
      await clicks.keep(target.space_id, req.queryId, req.cardId, new Date());
      return target.url;
    });
  }
}
