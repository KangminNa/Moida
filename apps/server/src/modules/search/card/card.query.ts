import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import { cards } from '../search.schema';
import type { CardRow } from '../search.tables';
import { type CardIdInput, ListCardsInput } from './card.input';
import { CardPageView, CardView } from './card.view';

// 카드 읽기 (콘솔, 관리자만). 검색(방문자 · 에이전트)은 query/의 SearchQuery가 읽는다
@Injectable()
export class CardQuery extends BaseQuery {
  /** 최근 것부터 한 쪽. q는 grep 칸의 부분 일치 (pg_bigm 인덱스) */
  async list(actor: Actor, req: ListCardsInput): Promise<CardPageView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const q =
      req.q === null ? this.sql`` : this.sql`AND grep_text LIKE ${`%${CardQuery.literal(req.q)}%`}`;
    const category = req.category === null ? this.sql`` : this.sql`AND category = ${req.category}`;
    const before = req.before === null ? this.sql`` : this.sql`AND id < ${req.before}`;
    const rows = await this.sql<CardRow[]>`
      SELECT * FROM search.cards
      WHERE space_id = ${spaceId} ${q} ${category} ${before}
      ORDER BY id DESC LIMIT ${ListCardsInput.PAGE + 1}`;
    const { items, next } = this.pageOf(rows, ListCardsInput.PAGE, (last) => last.id);
    return new CardPageView(items, next);
  }

  /** LIKE의 특수 글자(% _ \\)를 글자 그대로 */
  static literal(text: string): string {
    return text.replace(/[\\%_]/g, '\\$&');
  }

  /** 한 장 (관리자만) */
  async get(actor: Actor, req: CardIdInput): Promise<CardView> {
    actor.assertOwner();
    const row = await this.row(cards, { space_id: actor.requireSpace(), id: req.id });
    if (!row) throw new NotFound('카드를 찾을 수 없어요');
    return new CardView(row);
  }
}
