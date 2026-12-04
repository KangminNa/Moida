import { Injectable } from '@nestjs/common';
import { type Actor, EntityService, Idempotency, type Sql } from '../../platform';
import type { CardRow } from '../search.tables';
import { Card } from './card';
import type { CardVisibilityInput, SaveCardInput } from './card.input';
import { CardRepository } from './card.repository';
import { CardReceiptView } from './card.view';

// 카드 쓰기 (docs/검색.md 13.3): 관리자가 넣기(콘솔) · 에이전트가 넣기(작업 토큰, save_card) · 공개 여부 바꾸기(관리자).
// 같은 내용(digest)은 한 번만 쌓고 duplicate로 알린다. replaces를 주면 새 카드를 쌓고 옛 카드에 replacedBy를 적는다
@Injectable()
export class CardService extends EntityService<Card> {
  private static readonly ADD = 'search_card_add';

  protected store(tx: Sql): CardRepository {
    return new CardRepository(tx);
  }

  /** 관리자가 넣는다. 공개 여부는 고를 수 있고 비우면 비공개 */
  add(actor: Actor, req: SaveCardInput): Promise<CardReceiptView> {
    actor.assertOwner();
    return this.save(actor.requireSpace(), actor.id ?? '', req, {
      createdBy: Card.OWNER,
      visibility: req.visibility ?? 'private',
      taskId: null,
    });
  }

  /**
   * 에이전트가 넣는다 (작업 토큰만). AI가 넣은 카드는 늘 비공개로 쌓이고 공개는 관리자가 정한다
   * (docs/검색.md 13.1: 수집 일의 카드 공개는 S3의 수집기에서)
   */
  addByAgent(actor: Actor, req: SaveCardInput): Promise<CardReceiptView> {
    const taskId = actor.runTask();
    if (taskId === null) actor.assertOwner();
    return this.save(actor.requireSpace(), taskId ?? actor.id ?? '', req, {
      createdBy: taskId === null ? Card.OWNER : Card.AI,
      visibility: 'private',
      taskId,
    });
  }

  /** 공개 여부 (관리자만). 본 version이 지금과 다르면 409 */
  async setVisibility(actor: Actor, req: CardVisibilityInput): Promise<CardReceiptView> {
    const card = await this.changeAsOwner(actor, req, (c) => c.show(req.visibility));
    return new CardReceiptView(card.view(), 'saved');
  }

  private save(
    spaceId: string,
    caller: string,
    req: SaveCardInput,
    by: { createdBy: CardRow['created_by']; visibility: string; taskId: string | null },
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
}
