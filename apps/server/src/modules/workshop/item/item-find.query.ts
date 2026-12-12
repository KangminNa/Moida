import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, type FindHit, type FindInput, FindQuery } from '../../platform';

// 찾기의 작업 결과물 몫 (2026-12-12): 결과물의 제목 · 마지막 버전의 글. 보관한 작업의 것도 찾는다 (읽기만).
// platform FindQuery에 종류 room_item으로 등록한다
@Injectable()
export class ItemFindQuery extends BaseQuery {
  static readonly KIND = 'room_item';

  async found(actor: Actor, input: FindInput): Promise<FindHit[]> {
    const spaceId = FindQuery.spaceOf(actor);
    const rows = await this.sql<
      {
        id: string;
        room_id: string;
        title: string;
        at: Date;
        place: string;
        snippet: string | null;
      }[]
    >`
      SELECT i.id, i.room_id, i.title, coalesce(v.created_at, i.created_at) AS at, r.name AS place,
             ${this.foundAround('v.body', input)} AS snippet
        FROM workshop.items i
        JOIN workshop.rooms r ON r.id = i.room_id
        LEFT JOIN LATERAL (
          SELECT body, created_at FROM workshop.item_versions
           WHERE item_id = i.id ORDER BY n DESC LIMIT 1
        ) v ON true
       WHERE i.space_id = ${spaceId}
         AND (${this.foundIn('i.title', input)} OR ${this.foundIn('v.body', input)})
       ORDER BY at DESC, i.id DESC LIMIT ${input.perKind}`;
    return rows.map((r) => ({
      kind: ItemFindQuery.KIND,
      id: r.id,
      title: r.title,
      snippet: r.snippet,
      at: r.at,
      href: `/admin/rooms/${r.room_id}`,
      place: r.place,
    }));
  }
}
