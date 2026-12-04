import { Injectable } from '@nestjs/common';
import {
  type Actor,
  EntityService,
  Forbidden,
  Idempotency,
  RuleViolation,
  type Sql,
} from '../../platform';
import { Collect } from '../collect/collect';
import { CollectRepository } from '../collect/collect.repository';
import type { CardRow } from '../search.tables';
import { Card } from './card';
import type { SaveCardInput } from './card.input';
import { CardRepository } from './card.repository';
import { CardReceiptView } from './card.view';

// 카드 쓰기 (docs/검색.md 13.3): 관리자가 넣기(콘솔) · 에이전트가 넣기(작업 토큰, save_card). 공개 여부는 없다 (13b).
// 같은 내용(digest)은 한 번만 쌓고 duplicate로 알린다. replaces를 주면 새 카드를 쌓고 옛 카드에 replacedBy를 적는다.
// 수집 일(13e)은 collect_id를 실어 넣는다: 그 수집의 작업 토큰이어야 하고, 도는 수집에 30장까지 (넘으면 422 collect_full)
@Injectable()
export class CardService extends EntityService<Card> {
  private static readonly ADD = 'search_card_add';

  protected store(tx: Sql): CardRepository {
    return new CardRepository(tx);
  }

  /** 관리자가 넣는다 */
  add(actor: Actor, req: SaveCardInput): Promise<CardReceiptView> {
    actor.assertOwner();
    return this.save(actor.requireSpace(), actor.id ?? '', req, {
      createdBy: Card.OWNER,
      taskId: null,
    });
  }

  /** 에이전트가 넣는다 (작업 토큰, 없으면 관리자). 쓴 쪽 ai · 그 작업 id */
  addByAgent(actor: Actor, req: SaveCardInput): Promise<CardReceiptView> {
    const taskId = actor.runTask();
    if (taskId === null) actor.assertOwner();
    if (req.collectId !== null && (taskId === null || !actor.mayRead(req.collectId)))
      throw new Forbidden('collect', '이 수집의 작업 토큰이 아니에요');
    return this.save(actor.requireSpace(), taskId ?? actor.id ?? '', req, {
      createdBy: taskId === null ? Card.OWNER : Card.AI,
      taskId,
    });
  }

  private save(
    spaceId: string,
    caller: string,
    req: SaveCardInput,
    by: { createdBy: CardRow['created_by']; taskId: string | null },
  ): Promise<CardReceiptView> {
    return this.transaction(async (tx) => {
      const cards = new CardRepository(tx);
      const once = new Idempotency(tx, caller || spaceId, req.requestId, CardService.ADD);
      const before = await once.previous();
      if (before)
        return new CardReceiptView(
          (await cards.load(spaceId, String(before.cardId))).view(),
          before.status as 'saved' | 'duplicate' | 'replaced',
        );
      const now = new Date();
      const card = Card.open({ ...req, spaceId, ...by }, now);
      const same = await cards.sameAs(spaceId, card.digest);
      if (same) {
        await once.remember({ cardId: same.id, status: 'duplicate' });
        return new CardReceiptView(same.view(), 'duplicate');
      }
      if (req.collectId !== null) await CardService.assertRoom(tx, spaceId, req.collectId, now);
      const old = req.replaces === null ? null : await cards.lock(spaceId, req.replaces);
      await cards.save(card);
      if (old) {
        old.replaceWith(card);
        await cards.save(old);
      }
      const status = old ? 'replaced' : 'saved';
      await once.remember({ cardId: card.id, status });
      return new CardReceiptView(card.view(), status);
    });
  }

  /** 수집이 아직 돌고 카드 자리가 남았나 */
  private static async assertRoom(
    tx: Sql,
    spaceId: string,
    collectId: string,
    now: Date,
  ): Promise<void> {
    const collects = new CollectRepository(tx);
    (await collects.lock(spaceId, collectId)).assertCollecting(now);
    if ((await collects.cardsOf(collectId)) >= Collect.CARDS_MAX)
      throw new RuleViolation(`한 수집은 카드 ${Collect.CARDS_MAX}장까지예요`).because(
        'collect_full',
      );
  }
}
