import { TableRepository } from '../../platform';
import { articles } from '../search.schema';
import type { ArticleRow, CardRow } from '../search.tables';
import { Article } from './article';
import type { CheckCard } from './article-check.policy';

// search.articles ↔ Article (추가만). 모집단의 카드 읽기도 여기서 (글을 쓰고 검사할 때 함께 본다)
export class ArticleRepository extends TableRepository<ArticleRow, Article> {
  protected readonly table = articles;
  protected readonly noun = '글';

  protected toEntity(row: ArticleRow): Article {
    return Article.restore(row);
  }

  /** 같은 모집단의 글 (캐시) */
  async cached(spaceId: string, key: string, hash: string): Promise<ArticleRow | null> {
    const [row] = await this.sql<ArticleRow[]>`
      SELECT * FROM search.articles WHERE space_id = ${spaceId} AND key = ${key} AND population_hash = ${hash}`;
    return row ?? null;
  }

  /** 같은 질문 열쇠의 가장 최근 글 (차이 고치기의 앞 글) */
  async latestOfKey(
    spaceId: string,
    key: string,
  ): Promise<Pick<ArticleRow, 'id' | 'created_at'> | null> {
    const [row] = await this.sql<Pick<ArticleRow, 'id' | 'created_at'>[]>`
      SELECT id, created_at FROM search.articles
      WHERE space_id = ${spaceId} AND key = ${key} ORDER BY created_at DESC LIMIT 1`;
    return row ?? null;
  }

  /** 모집단(해시)의 카드: 검사할 id · 인용 · 한 줄과 카테고리. 순서는 모집단 그대로 */
  async populationCards(
    spaceId: string,
    hash: string,
  ): Promise<(CheckCard & Pick<CardRow, 'category'>)[]> {
    return this.sql<(CheckCard & Pick<CardRow, 'category'>)[]>`
      SELECT c.id, c.quote, c.line, c.category
      FROM search.populations p
      CROSS JOIN LATERAL unnest(p.card_ids) WITH ORDINALITY AS u(id, n)
      JOIN search.cards c ON c.id = u.id
      WHERE p.space_id = ${spaceId} AND p.hash = ${hash}
      ORDER BY u.n`;
  }

  /** 그 모집단을 만든 질문 읽기 (search.queries의 가장 최근 것) */
  async readingOf(
    spaceId: string,
    key: string,
    hash: string,
  ): Promise<Readonly<Record<string, unknown>>> {
    const [row] = await this.sql<{ reading: Record<string, unknown> }[]>`
      SELECT reading FROM search.queries
      WHERE space_id = ${spaceId} AND key = ${key} AND population_hash = ${hash}
      ORDER BY created_at DESC LIMIT 1`;
    return row?.reading ?? {};
  }
}
