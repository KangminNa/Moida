import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database } from '../../platform';
import { RoomQuery } from '../room/room.query';

// 작업의 Penpot 결과물 (W2d 가져오기 목록 · K2c 적용): 파일 id → 결과물 · 마지막 판의 revn · AI 사본이면 어느 결과물의 것인지.
// ItemQuery가 300줄에 닿아 나눴다
@Injectable()
export class PenpotItemQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
  ) {
    super(db);
  }

  /** 작업의 Penpot 결과물: 파일 id → 결과물 · 마지막 판의 revn (W2d 가져오기 목록) */
  async of(
    actor: Actor,
    roomId: string,
  ): Promise<
    Map<string, { itemId: string | null; lastRevn: number | null; aiFor: string | null }>
  > {
    const seat = await this.rooms.seat(actor, roomId, false);
    const rows = await this.sql<{ file: string; item: string; revn: number | null }[]>`
      SELECT i.penpot_file_id AS file, i.id AS item,
        (SELECT v.penpot_revn FROM workshop.item_versions v
          WHERE v.item_id = i.id ORDER BY v.n DESC LIMIT 1) AS revn
      FROM workshop.items i
      WHERE i.room_id = ${seat.room.id} AND i.penpot_file_id IS NOT NULL`;
    // AI의 사본 파일 "<이름> · AI 제안" (W3f-1): 목록에서 어느 결과물의 사본인지 보인다
    const copies = await this.sql<{ file: string; item: string }[]>`
      SELECT ai_file_id AS file, item_id AS item FROM workshop.design_files
      WHERE room_id = ${seat.room.id} AND applied_at IS NULL`;
    const known = new Map(
      rows.map((r) => [
        r.file,
        { itemId: r.item as string | null, lastRevn: r.revn, aiFor: null as string | null },
      ]),
    );
    for (const c of copies)
      known.set(c.file, {
        itemId: known.get(c.file)?.itemId ?? null,
        lastRevn: known.get(c.file)?.lastRevn ?? null,
        aiFor: c.item,
      });
    return known;
  }
}
