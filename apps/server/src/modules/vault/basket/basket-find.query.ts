import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, type FindHit, type FindInput, FindQuery } from '../../platform';

// 찾기의 스크랩 몫 (2026-12-12): 담은 소재의 제목 · 주소 · 메모. platform FindQuery에 종류 scrap으로 등록한다
@Injectable()
export class BasketFindQuery extends BaseQuery {
  static readonly KIND = 'scrap';

  async found(actor: Actor, input: FindInput): Promise<FindHit[]> {
    const spaceId = FindQuery.spaceOf(actor);
    const rows = await this.sql<
      {
        id: string;
        title: string | null;
        url: string | null;
        created_at: Date;
        snippet: string | null;
      }[]
    >`
      SELECT i.id, i.title, i.url, i.created_at, ${this.foundAround('i.note', input)} AS snippet
        FROM work.basket_items i JOIN work.baskets b ON b.id = i.basket_id
       WHERE b.space_id = ${spaceId}
         AND (${this.foundIn('i.title', input)} OR ${this.foundIn('i.url', input)}
              OR ${this.foundIn('i.note', input)})
       ORDER BY i.created_at DESC, i.id DESC LIMIT ${input.perKind}`;
    return rows.map((r) => ({
      kind: BasketFindQuery.KIND,
      id: r.id,
      title: r.title || r.url || '제목 없음',
      snippet: r.snippet,
      at: r.created_at,
      href: '/admin/library/basket',
      place: null,
    }));
  }
}
