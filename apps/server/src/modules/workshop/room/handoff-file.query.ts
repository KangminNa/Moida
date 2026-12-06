import { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  BlobStore,
  Database,
  Forbidden,
  NotFound,
  SecretBox,
} from '../../platform';
import { ItemFile } from '../item/item.query';
import type { HandoffDownloadInput } from './handoff.input';
import { type HandoffLineRow, HandoffTicketView } from './handoff.view';
import { HandoffFiles } from './handoff-file.policy';
import { HandoffTicket } from './handoff-ticket';
import { RoomQuery } from './room.query';
import { RoomSeat } from './room-seat.policy';

// 넘겨받은 파일 받기 (K3b-1, docs/작업장.md 18.5): 코드 칸의 러너가 그 일의 작업 토큰으로 표를 받고(MCP room_download_begin),
// 표로 GET api/room-versions/download에서 파일 하나를 흘려 받아 inputs/handoff/에 둔다.
// 받을 수 있는 것은 그 일의 작업이 받은 넘김의 버전뿐이다 (H-D5 읽기만: 받은 쪽은 파일을 고치지 않는다)
@Injectable()
export class HandoffFileQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly blobs: BlobStore,
    private readonly box: SecretBox,
  ) {
    super(db);
  }

  /** 받기 표. 에이전트의 작업 토큰만 (회원의 AI 토큰 · 기기는 403), 받지 않은 버전 · 없는 파일은 404 */
  async begin(actor: Actor, req: HandoffDownloadInput): Promise<HandoffTicketView> {
    if (actor.kind !== 'agent') throw new Forbidden(actor.kind, '작업 토큰만 받을 수 있어요');
    const spaceId = RoomSeat.spaceOf(actor);
    const roomId = await this.rooms.workRoom(actor);
    const row = await this.received(spaceId, roomId, req.versionId);
    const file = row ? HandoffFiles.list(row).find((f) => f.part === req.part) : undefined;
    if (!row || !file) throw new NotFound('받은 버전의 파일이 아니에요');
    const now = new Date();
    const ticket = new HandoffTicket(spaceId, roomId, req.versionId, req.part);
    return new HandoffTicketView(
      HandoffTicket.PATH,
      HandoffTicket.HEADER,
      ticket.seal(this.box, now),
      HandoffTicket.expiresAt(now),
      file,
    );
  }

  /** 표로 파일 하나 (로그인 없음: 표가 허락이다). 그 사이 넘김이 없어졌으면 404 */
  async download(token: string | null): Promise<ItemFile> {
    const ticket = HandoffTicket.open(this.box, token, new Date());
    const row = await this.received(ticket.spaceId, ticket.roomId, ticket.versionId);
    const file = row ? HandoffFiles.list(row).find((f) => f.part === ticket.part) : undefined;
    if (!row || !file) throw new NotFound('받은 버전의 파일이 아니에요');
    if (file.part === 'body') {
      const text = Buffer.from(row.body ?? '', 'utf8');
      return new ItemFile(file.name, file.mime, text.length, Readable.from([text]), false);
    }
    const page = HandoffFiles.pageOf(file.part);
    const [hash, bytes] =
      page !== null
        ? await this.page(ticket.versionId, page)
        : file.part === 'source'
          ? [row.source_blob_hash, Number(row.source_bytes)]
          : [row.blob_hash, Number(row.bytes)];
    if (!hash) throw new NotFound('없는 파일이에요');
    return new ItemFile(file.name, file.mime, bytes, await this.blobs.open(hash), false);
  }

  /** 그 작업이 받은 넘김의 버전 (글은 통째로) */
  private async received(
    spaceId: string,
    roomId: string,
    versionId: string,
  ): Promise<HandoffLineRow | null> {
    const [row] = await this.sql<HandoffLineRow[]>`
      SELECT h.*, fr.name AS from_name, fr.kind AS from_kind, tr.name AS to_name, tr.kind AS to_kind,
        i.id AS item_id, i.title AS item_title, i.kind AS item_kind,
        v.n, v.mime, v.bytes, v.link, v.output_id, v.blob_hash, v.source_blob_hash, v.source_bytes, v.body,
        octet_length(v.body) AS body_bytes,
        (SELECT count(*) FROM workshop.card_pages cp WHERE cp.item_version_id = v.id)::int AS pages
      FROM workshop.handoffs h
      JOIN workshop.rooms fr ON fr.id = h.from_room_id
      JOIN workshop.rooms tr ON tr.id = h.to_room_id
      JOIN workshop.item_versions v ON v.id = h.item_version_id
      JOIN workshop.items i ON i.id = v.item_id
      WHERE h.space_id = ${spaceId} AND h.to_room_id = ${roomId} AND h.item_version_id = ${versionId}
      LIMIT 1`;
    return row ?? null;
  }

  private async page(versionId: string, page: number): Promise<[string | null, number]> {
    const [row] = await this.sql<{ blob_hash: string; bytes: string }[]>`
      SELECT blob_hash, bytes FROM workshop.card_pages
      WHERE item_version_id = ${versionId} AND page = ${page}`;
    return row ? [row.blob_hash, Number(row.bytes)] : [null, 0];
  }
}
