import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  BlobStore,
  Database,
  FileSniff,
  NotFound,
  RuleViolation,
} from '../../platform';
import { RoomSeat } from '../room/room-seat.policy';
import type { CardPageRow, ItemVersionRow } from '../workshop.tables';
import { CardPutView } from './card.view';

// 카드뉴스 읽기 (작업장 W4b, docs/작업장.md 15.2): 그림 슬롯이 가리키는 그림, MCP room_card의 답
@Injectable()
export class CardQuery extends BaseQuery {
  /** 그림 슬롯에 넣는 그림 한 장 · 모두 (서버 브라우저로 보내는 문서가 너무 커지지 않게) */
  static readonly IMAGE_MAX = 5 * 1024 * 1024;
  private static readonly IMAGES_MAX = 20 * 1024 * 1024;
  private static readonly IMAGES = [FileSniff.PNG, FileSniff.JPEG, FileSniff.WEBP, FileSniff.GIF];

  constructor(
    db: Database,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  /**
   * 그림 슬롯의 값(버전 id) → data: 주소. 같은 작업의 파일 결과물 · 그림 형식 버전만 (아니면 빠지고 CardDeck이 422 card_slot).
   * 크기를 넘으면 422 card_slot. 자리(roomId)는 부르는 쪽이 RoomQuery.seat로 본 것
   */
  async images(actor: Actor, roomId: string, ids: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    if (ids.length === 0) return found;
    const rows = await this.sql<Pick<ItemVersionRow, 'id' | 'blob_hash' | 'mime' | 'bytes'>[]>`
      SELECT v.id, v.blob_hash, v.mime, v.bytes FROM workshop.item_versions v
      JOIN workshop.items i ON i.id = v.item_id
      WHERE v.id = ANY(${ids as string[]}::uuid[]) AND i.room_id = ${roomId}
        AND i.space_id = ${RoomSeat.spaceOf(actor)} AND i.kind = 'file'
        AND v.blob_hash IS NOT NULL AND v.mime = ANY(${CardQuery.IMAGES}::text[])`;
    let total = 0;
    for (const row of rows) {
      total += Number(row.bytes);
      if (Number(row.bytes) > CardQuery.IMAGE_MAX || total > CardQuery.IMAGES_MAX)
        throw new RuleViolation('그림은 한 장 5MB · 모두 20MB까지예요').because('card_slot');
      const chunks: Buffer[] = [];
      for await (const chunk of await this.blobs.open(String(row.blob_hash)))
        chunks.push(Buffer.from(chunk as Uint8Array));
      found.set(row.id, `data:${row.mime};base64,${Buffer.concat(chunks).toString('base64')}`);
    }
    return found;
  }

  /** MCP room_card의 답: 결과물 · 마지막 버전의 번호 · 장들 */
  async putResult(actor: Actor, itemId: string): Promise<CardPutView> {
    const [version] = await this.sql<Pick<ItemVersionRow, 'id' | 'item_id' | 'n'>[]>`
      SELECT v.id, v.item_id, v.n FROM workshop.item_versions v
      JOIN workshop.items i ON i.id = v.item_id
      WHERE v.item_id = ${itemId} AND i.space_id = ${RoomSeat.spaceOf(actor)}
      ORDER BY v.n DESC LIMIT 1`;
    if (!version) throw new NotFound('없는 결과물이에요');
    const pages = await this.sql<CardPageRow[]>`
      SELECT * FROM workshop.card_pages WHERE item_version_id = ${version.id} ORDER BY page`;
    return new CardPutView(version, pages);
  }
}
