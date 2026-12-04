import { BaseEntity, TableEntity } from '../../platform';
import type { ArticleNew, ArticleRow } from '../search.tables';
import { type ArticleBody, ArticleCheck, type CheckCard } from './article-check.policy';
import type { Write } from './write';

// 글 (search.articles, 추가만, docs/검색.md 13b): 모집단 하나(key + 해시)에 하나. 공개 여부는 없다 (글은 검색 결과다).
// 본문은 정해진 모양의 JSON이고 항목은 카드 id를 가리킨다: 출처 이름 · 주소는 화면이 카드에서 붙인다
export class Article extends TableEntity<ArticleRow, ArticleNew> {
  /** 차이 고치기를 하는 앞 글의 나이: 넘으면 새 글로 */
  static readonly DIFF_DAYS = 14;

  /** 검사를 지난 글. cards는 그 모집단의 카드 전부 (떨어지면 RuleViolation) */
  static write(
    write: Write,
    body: ArticleBody,
    cards: readonly (CheckCard & { category?: string })[],
    reading: Readonly<Record<string, unknown>>,
    now: Date,
  ): Article {
    ArticleCheck.shape(body);
    ArticleCheck.against(body, cards);
    const category = Article.categoryOf(body, cards);
    return new Article(
      {
        id: BaseEntity.newId(),
        space_id: write.spaceId,
        key: write.key,
        population_hash: write.populationHash,
        category: category.slice(0, 30),
        reading: { ...reading },
        body: { ...body },
        card_ids: cards.map((c) => c.id),
        base_article_id: write.baseArticleId,
        write_id: write.id,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: ArticleRow): Article {
    return new Article(row);
  }

  /** 글의 카테고리: 본 항목의 카드에서 가장 많은 것 (같으면 먼저 나온 것) */
  private static categoryOf(
    body: ArticleBody,
    cards: readonly (CheckCard & { category?: string })[],
  ): string {
    const count = new Map<string, number>();
    for (const item of body.items) {
      const c = cards.find((card) => card.id === item.cardId)?.category ?? '';
      if (c) count.set(c, (count.get(c) ?? 0) + 1);
    }
    let best = '';
    for (const [c, n] of count) if (n > (count.get(best) ?? 0)) best = c;
    return best;
  }

  /** 앞 글로 차이 고치기를 할 만큼 새로운가 */
  static fresh(createdAt: Date, now: Date): boolean {
    return now.getTime() - createdAt.getTime() <= Article.DIFF_DAYS * 86_400_000;
  }
}
