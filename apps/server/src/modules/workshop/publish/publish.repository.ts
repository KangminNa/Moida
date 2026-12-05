import { TableRepository } from '../../platform';
import { publishes } from '../workshop.schema';
import type { CardPageRow, ItemRow, ItemVersionRow, PublishRow } from '../workshop.tables';
import { Publish } from './publish';

/** 보낼 버전: 결과물 종류 · 제목 · 번호 · 글 */
export type PublishSource = Pick<ItemVersionRow, 'id' | 'item_id' | 'n' | 'body'> &
  Pick<ItemRow, 'kind' | 'title'>;

// workshop.publishes ↔ Publish (작업장 W4c). 보낼 버전과 카드뉴스의 장도 같은 모듈의 표에서 읽는다
export class PublishRepository extends TableRepository<PublishRow, Publish> {
  protected readonly table = publishes;
  protected readonly noun = '발행 계획';

  protected toEntity(row: PublishRow): Publish {
    return Publish.restore(row);
  }

  /** 같은 requestId로 다시 올린 계획 */
  sent(spaceId: string, requestId: string): Promise<Publish | null> {
    return this.findOne({ space_id: spaceId, request_id: requestId });
  }

  /** 같은 버전 · 대상에 기다리는 계획이 있는가 */
  async hasOpen(versionId: string, target: string): Promise<boolean> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM workshop.publishes
      WHERE item_version_id = ${versionId} AND target = ${target} AND state = 'pending'`;
    return (row?.n ?? 0) > 0;
  }

  /** 같은 버전을 같은 곳에 이미 보냈는가 */
  async wasSent(versionId: string, target: string, place: string): Promise<boolean> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM workshop.publishes
      WHERE item_version_id = ${versionId} AND target = ${target} AND place = ${place}
        AND state = 'approved'`;
    return (row?.n ?? 0) > 0;
  }

  /** 같은 버전의 계획 쓰기를 줄 세운다 (두 사람이 함께 올리거나 승인해도 하나만) */
  async lockVersion(versionId: string): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`workshop.publishes:${versionId}`}, 0))`;
  }

  /** 이 작업의 버전 (다른 작업의 것이면 null) */
  async source(roomId: string, versionId: string): Promise<PublishSource | null> {
    const [row] = await this.sql<PublishSource[]>`
      SELECT v.id, v.item_id, v.n, v.body, i.kind, i.title FROM workshop.item_versions v
      JOIN workshop.items i ON i.id = v.item_id
      WHERE v.id = ${versionId} AND i.room_id = ${roomId}`;
    return row ?? null;
  }

  /** 이 작업의 결과물의 버전 id (n이 없으면 마지막). 없으면 null */
  async versionOf(roomId: string, itemId: string, n: number | null): Promise<string | null> {
    const [row] = await this.sql<{ id: string }[]>`
      SELECT v.id FROM workshop.item_versions v JOIN workshop.items i ON i.id = v.item_id
      WHERE i.id = ${itemId} AND i.room_id = ${roomId}
        ${n === null ? this.sql`` : this.sql`AND v.n = ${n}`}
      ORDER BY v.n DESC LIMIT 1`;
    return row?.id ?? null;
  }

  /** 카드뉴스 버전의 장 (차례대로) */
  pages(versionId: string): Promise<Pick<CardPageRow, 'blob_hash' | 'width' | 'height'>[]> {
    return this.sql<Pick<CardPageRow, 'blob_hash' | 'width' | 'height'>[]>`
      SELECT blob_hash, width, height FROM workshop.card_pages
      WHERE item_version_id = ${versionId} ORDER BY page`;
  }
}
