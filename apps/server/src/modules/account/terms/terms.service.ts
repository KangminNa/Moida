import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Idempotency } from '../../platform';
import { Term } from './terms';
import type { AddTermInput } from './terms.input';
import { TermRepository } from './terms.repository';
import type { TermView } from './terms.view';

// 약관 쓰기 (관리자만, docs/작업장.md 12.1): 새 판을 쌓는다 (고치지 않는다). 같은 requestId는 한 번
@Injectable()
export class TermsService extends BaseService {
  private static readonly ADD = 'member_term_add';

  add(actor: Actor, req: AddTermInput): Promise<TermView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new TermRepository(tx);
      const once = new Idempotency(tx, actor.id ?? spaceId, req.requestId, TermsService.ADD);
      const before = await once.previous();
      if (before) return (await repo.load(spaceId, String(before.termId))).view();
      const term = Term.next(
        spaceId,
        req.kind,
        req.body,
        await repo.lastVersion(spaceId, req.kind),
        new Date(),
      );
      await repo.save(term);
      await once.remember({ termId: term.id });
      return term.view();
    });
  }
}
