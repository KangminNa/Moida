import { TableRepository } from '../../platform';
import type { LastPost } from '../suggestion/suggestion';
import { cardPages, items, itemVersions, suggestions } from '../workshop.schema';
import type { ItemRow } from '../workshop.tables';
import { Item } from './item';

// workshop.items ↔ Item, 새 판은 item_versions에 (추가만)
export class ItemRepository extends TableRepository<ItemRow, Item> {
  protected readonly table = items;
  protected readonly noun = '결과물';

  protected toEntity(row: ItemRow): Item {
    return Item.restore(row);
  }

  protected override async saveParts(item: Item): Promise<void> {
    const version = item.addedVersion;
    if (version) await this.insertRows(itemVersions, version);
    if (item.addedPages.length > 0) await this.insertRows(cardPages, item.addedPages);
    const suggestion = item.addedSuggestion;
    if (suggestion) await this.insertRows(suggestions, suggestion);
  }

  /** 글의 열린 제안 수 (W3e-1). 결과물을 잠근 뒤에 부른다 */
  async openSuggestions(itemId: string): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM workshop.suggestions WHERE item_id = ${itemId} AND state = 'open'`;
    return row?.n ?? 0;
  }

  /**
   * 글의 마지막 판과, 같이 쓰기 초안이 그 판 뒤에 바뀌었는가 (제안 모두 받기, K2b). 결과물을 잠근 뒤에 부른다.
   * 버전 저장 직후 편집기가 문서에 판 번호를 적어 초안이 조금 늦게 바뀌므로 30초는 같은 때로 본다
   */
  async lastPost(itemId: string): Promise<LastPost> {
    const [row] = await this.sql<LastPost[]>`
      SELECT v.n, v.body, coalesce(d.updated_at > v.created_at + interval '30 seconds', false) AS draft_ahead
      FROM workshop.item_versions v
      LEFT JOIN workshop.item_drafts d ON d.item_id = v.item_id
      WHERE v.item_id = ${itemId}
      ORDER BY v.n DESC LIMIT 1`;
    return row ?? { n: 0, body: null, draft_ahead: false };
  }

  /** 다음 판 번호. 결과물을 잠근 뒤에 부른다 (새 결과물이면 1) */
  async nextN(itemId: string): Promise<number> {
    const [row] = await this.sql<{ n: number | null }[]>`
      SELECT max(n) AS n FROM workshop.item_versions WHERE item_id = ${itemId}`;
    return (row?.n ?? 0) + 1;
  }

  /**
   * 파일 올리기를 줄 세운다 (크기 한도를 센 뒤 넣기까지): 작업마다, 회원이면 그 회원마다도.
   * 늘 작업 → 회원 순서라 서로 기다리며 막히지 않는다
   */
  async lockFiles(roomId: string, memberId: string | null): Promise<void> {
    for (const key of [`room:${roomId}`, ...(memberId === null ? [] : [`member:${memberId}`])])
      await this
        .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`workshop.item_files:${key}`}, 0))`;
  }

  /** 작업의 Penpot 파일 결과물을 잠근다 (W2d). 없으면 null */
  async lockPenpot(roomId: string, fileId: string): Promise<Item | null> {
    const [row] = await this.sql<ItemRow[]>`
      SELECT * FROM workshop.items WHERE room_id = ${roomId} AND penpot_file_id = ${fileId}
      FOR UPDATE`;
    return row ? Item.restore(row) : null;
  }

  /** 결과물의 마지막 판이 가져온 Penpot revn (없으면 null) */
  async lastRevn(itemId: string): Promise<number | null> {
    const [row] = await this.sql<{ revn: number | null }[]>`
      SELECT penpot_revn AS revn FROM workshop.item_versions
      WHERE item_id = ${itemId} ORDER BY n DESC LIMIT 1`;
    return row?.revn ?? null;
  }

  /** 한 작업의 판이 가리키는 파일 크기 합 (Penpot 묶음 포함) */
  async roomBytes(roomId: string): Promise<number> {
    const [row] = await this.sql<{ bytes: string | null }[]>`
      SELECT sum(v.bytes + v.source_bytes) AS bytes FROM workshop.item_versions v
      JOIN workshop.items i ON i.id = v.item_id WHERE i.room_id = ${roomId}`;
    return Number(row?.bytes ?? 0);
  }

  /** 한 회원이 올린 파일 크기 합 (모든 작업) */
  async memberBytes(memberId: string): Promise<number> {
    const [row] = await this.sql<{ bytes: string | null }[]>`
      SELECT sum(bytes + source_bytes) AS bytes FROM workshop.item_versions
      WHERE by_kind = 'member' AND by_id = ${memberId}`;
    return Number(row?.bytes ?? 0);
  }
}
