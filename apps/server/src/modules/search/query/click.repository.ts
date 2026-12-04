import { TableRepository } from '../../platform';
import { clicks } from '../search.schema';
import type { CardRow, ClickRow } from '../search.tables';
import { Click } from './click';

// search.clicks ↔ Click (추가만). 누른 카드는 그 검색의 모집단 안이어야 한다: 열린 리다이렉트가 되지 않게
export class ClickRepository extends TableRepository<ClickRow, Click> {
  protected readonly table = clicks;
  protected readonly noun = '출처 누름';

  protected toEntity(row: ClickRow): Click {
    return Click.restore(row);
  }

  /** 그 검색의 모집단에 든 카드의 공간 · 주소. 아니면 null */
  async target(
    queryId: string,
    cardId: string,
  ): Promise<(Pick<CardRow, 'space_id' | 'url'> & { query_id: string }) | null> {
    const [row] = await this.sql<(Pick<CardRow, 'space_id' | 'url'> & { query_id: string })[]>`
      SELECT q.id AS query_id, c.space_id, c.url
      FROM search.queries q
      JOIN search.populations p ON p.space_id = q.space_id AND p.hash = q.population_hash
      JOIN search.cards c ON c.id = ${cardId} AND c.space_id = q.space_id
      WHERE q.id = ${queryId} AND ${cardId} = ANY(p.card_ids)`;
    return row ?? null;
  }

  /** 처음 누름만 남긴다 ((검색, 카드)마다 advisory 잠금 뒤 있는지 본다) */
  async keep(spaceId: string, queryId: string, cardId: string, now: Date): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.click:${queryId}:${cardId}`}, 0))`;
    if (await this.exists(clicks, { query_id: queryId, card_id: cardId })) return;
    await this.save(Click.open({ spaceId, queryId, cardId }, now));
  }
}
