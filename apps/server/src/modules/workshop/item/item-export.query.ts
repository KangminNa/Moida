import { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  BlobStore,
  Database,
  Forbidden,
  NotFound,
  RuleViolation,
  TooLarge,
  type ZipPart,
  ZipStream,
} from '../../platform';
import type { RoomIdInput } from '../room/room.input';
import { RoomQuery } from '../room/room.query';
import { RoomSeat } from '../room/room-seat.policy';
import type {
  BriefLineRow,
  CardPageRow,
  ItemRow,
  ItemVersionRow,
  RoomRow,
} from '../workshop.tables';
import type { ItemIdInput } from './item.input';
import { ItemExportShape } from './item-export.policy';

/** 결과물과 그 마지막 버전 (작업 zip) */
type LatestLine = ItemRow &
  Omit<ItemVersionRow, 'id' | 'created_at' | 'by_kind' | 'by_id'> & {
    version_id: string;
    version_created_at: Date;
  };

/** 내려줄 묶음 하나: 늘 내려받기 (nosniff · 아무것도 열지 않는 CSP는 Controller가) */
export class ItemExport {
  static readonly CSP = "sandbox; default-src 'none'";

  constructor(
    private readonly name: string,
    readonly mime: string,
    readonly size: number,
    readonly stream: Readable,
  ) {}

  get disposition(): string {
    const ascii = this.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(this.name)}`;
  }
}

// 결과물 내보내기 (작업장 W4d, docs/작업장.md 15.4): 받아 가기라 승인이 없다 (원칙 7은 바깥으로 보내기).
// 짧은 읽기로 권한 · 담을 것을 정하고, 파일은 트랜잭션 밖에서 BlobStore로 흘려 보낸다 (ZipStream: 메모리에 파일 하나도 올리지 않음).
// 버전 하나: 보기 권한 이상 (지금 파일을 받는 사람과 같다), 글 md · 카드뉴스 PNG zip. 작업 전체 zip: 관리자 · 편집 권한 이상.
// 에이전트는 받지 못한다 (MCP로 읽는다). 댓글 · 지난 버전 · 제안 · 검토 · 발행 계획 · 회원 정보는 싣지 않는다
@Injectable()
export class ItemExportQuery extends BaseQuery {
  /** 작업 zip 한도 (파일 합) */
  static readonly ROOM_MAX = 500 * 1024 * 1024;
  /** 작업 zip에 담는 결과물 수 */
  static readonly ITEMS_MAX = 2000;
  private static readonly MD = 'text/markdown; charset=utf-8';
  private static readonly ZIP = 'application/zip';

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  /** 버전 하나: 글은 md, 카드뉴스는 장마다 PNG + slots.json의 zip. 그 밖은 422 export_kind */
  async version(actor: Actor, req: ItemIdInput): Promise<ItemExport> {
    ItemExportQuery.assertPerson(actor);
    const [row] = await this.sql<(ItemVersionRow & Pick<ItemRow, 'room_id' | 'kind' | 'title'>)[]>`
      SELECT v.*, i.room_id, i.kind, i.title FROM workshop.item_versions v
      JOIN workshop.items i ON i.id = v.item_id
      WHERE v.id = ${req.id} AND i.space_id = ${RoomSeat.spaceOf(actor)}`;
    if (!row) throw new NotFound('없는 버전이에요');
    const seat = await this.rooms.seat(actor, row.room_id, false);
    const base = `${ItemExportShape.name(row.title)}-v${row.n}`;
    if (row.kind === 'post') {
      const md = Buffer.from(
        ItemExportShape.post({ id: row.item_id, title: row.title }, row, seat.room),
        'utf8',
      );
      return new ItemExport(`${base}.md`, ItemExportQuery.MD, md.length, Readable.from([md]));
    }
    if (row.kind !== 'card')
      throw new RuleViolation('글 · 카드뉴스만 내보내요 (파일은 버전에서 받아요)').because(
        'export_kind',
      );
    const parts = this.cardParts('', await this.pages([row.id]), row);
    return new ItemExport(
      `${base}.zip`,
      ItemExportQuery.ZIP,
      ZipStream.sizeOf(parts),
      ZipStream.of(parts),
    );
  }

  /** 작업 전체: room.md와 결과물마다 마지막 버전. 관리자 · 편집 권한 이상, 파일 합이 500MB를 넘으면 413 */
  async room(actor: Actor, req: RoomIdInput, now: Date): Promise<ItemExport> {
    ItemExportQuery.assertPerson(actor);
    const seat = await this.rooms.seat(actor, req.id, false);
    seat.assertMay('edit');
    const lines = await this.sql<Pick<BriefLineRow, 'section' | 'body'>[]>`
      SELECT section, body FROM workshop.brief_lines
      WHERE room_id = ${seat.room.id} AND ended_at IS NULL ORDER BY created_at`;
    const latest = await this.sql<LatestLine[]>`
      SELECT DISTINCT ON (i.id) i.*, v.id AS version_id, v.n, v.body, v.blob_hash, v.mime, v.bytes,
        v.card_slots, v.created_at AS version_created_at
      FROM workshop.items i JOIN workshop.item_versions v ON v.item_id = i.id
      WHERE i.room_id = ${seat.room.id}
      ORDER BY i.id, v.n DESC LIMIT ${ItemExportQuery.ITEMS_MAX}`;
    const pages = await this.pages(
      latest.filter((l) => l.kind === 'card').map((l) => l.version_id),
    );
    const parts: ZipPart[] = [
      { path: 'room.md', content: ItemExportShape.room(seat.room, lines, now) },
    ];
    for (const line of latest) parts.push(...this.itemParts(line, pages, seat.room));
    const bytes = parts.reduce((sum, p) => sum + ZipStream.lengthOf(p), 0);
    if (bytes > ItemExportQuery.ROOM_MAX)
      throw new TooLarge('500MB가 넘는 작업이에요 (결과물은 버전마다 받아요)').because(
        'export_too_large',
      );
    return new ItemExport(
      `${ItemExportShape.name(seat.room.name)}.zip`,
      ItemExportQuery.ZIP,
      ZipStream.sizeOf(parts),
      ZipStream.of(parts),
    );
  }

  /** 결과물 하나의 마지막 버전 → zip 안의 파일들 (Penpot은 썸네일만, 묶음은 버전에서 받는다) */
  private itemParts(
    line: LatestLine,
    pages: ReadonlyMap<string, CardPageRow[]>,
    room: Pick<RoomRow, 'name'>,
  ): ZipPart[] {
    const name = ItemExportShape.unique(line.title, line.id);
    switch (line.kind) {
      case 'post':
        return [
          {
            path: `posts/${name}.md`,
            content: ItemExportShape.post(
              line,
              { n: line.n, body: line.body, created_at: line.version_created_at },
              room,
            ),
          },
        ];
      case 'card':
        return this.cardParts(`cards/${name}/`, pages, { ...line, id: line.version_id });
      case 'draft':
        return this.fileParts(`drafts/${name}.html`, line);
      case 'penpot':
        return this.fileParts(`penpot/${name}.png`, line);
      default:
        return this.fileParts(
          `files/${line.id.slice(0, 8)}-${ItemExportShape.name(line.title)}`,
          line,
        );
    }
  }

  private fileParts(path: string, line: Pick<LatestLine, 'blob_hash' | 'bytes'>): ZipPart[] {
    const hash = line.blob_hash;
    if (!hash) return [];
    return [{ path, content: { size: Number(line.bytes), open: () => this.blobs.open(hash) } }];
  }

  /** 카드뉴스 버전 하나: 01.png … + slots.json */
  private cardParts(
    prefix: string,
    pages: ReadonlyMap<string, CardPageRow[]>,
    version: Pick<ItemVersionRow, 'id' | 'card_slots'>,
  ): ZipPart[] {
    const parts: ZipPart[] = (pages.get(version.id) ?? []).map((p) => ({
      path: `${prefix}${String(p.page).padStart(2, '0')}.png`,
      content: { size: Number(p.bytes), open: () => this.blobs.open(p.blob_hash) },
    }));
    parts.push({
      path: `${prefix}slots.json`,
      content: `${JSON.stringify(version.card_slots ?? null, null, 2)}\n`,
    });
    return parts;
  }

  private async pages(versionIds: readonly string[]): Promise<Map<string, CardPageRow[]>> {
    const rows =
      versionIds.length === 0
        ? []
        : await this.sql<CardPageRow[]>`
            SELECT * FROM workshop.card_pages
            WHERE item_version_id = ANY(${versionIds as string[]}::uuid[])
            ORDER BY item_version_id, page`;
    const out = new Map<string, CardPageRow[]>();
    for (const r of rows) out.set(r.item_version_id, [...(out.get(r.item_version_id) ?? []), r]);
    return out;
  }

  /** 사람만 (에이전트 · 작업 토큰은 MCP로 읽는다) */
  private static assertPerson(actor: Actor): void {
    if (actor.kind === 'agent') throw new Forbidden('owner', '사람만 내보내요');
  }
}
