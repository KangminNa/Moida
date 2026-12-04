import { TableRepository } from '../../platform';
import { cards } from '../search.schema';
import type { CardRow } from '../search.tables';
import { Card } from './card';

// search.cards ↔ Card (docs/검색.md 5장)
export class CardRepository extends TableRepository<CardRow, Card> {
  protected readonly table = cards;
  protected readonly noun = '카드';

  protected toEntity(row: CardRow): Card {
    return Card.restore(row);
  }

  /** 같은 내용의 카드 (공간 안에서 하나) */
  sameAs(spaceId: string, digest: string): Promise<Card | null> {
    return this.findOne({ space_id: spaceId, digest });
  }
}
