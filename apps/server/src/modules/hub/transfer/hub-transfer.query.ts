import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { DrivePolicy } from '../../drive';
import { type Actor, AgentActor, BaseQuery, BlobStore, Database, NotFound } from '../../platform';
import { Hub } from '../computer/hub';
import type { TransferRow } from '../hub.tables';
import { HubTransfer } from './hub-transfer';
import type { TransferIdInput } from './hub-transfer.input';
import { HubFileView, HubTransferView } from './hub-transfer.view';

/** 허브 앱에 내려줄 파일 하나 (형식 · 크기 · 해시 · 흐름). 머리글은 입구가 붙인다 */
export class TransferContent {
  /** 내려받기만: 브라우저로 열려도 스크립트가 돌지 않게 */
  static readonly CSP = "sandbox; default-src 'none'";

  constructor(
    readonly mime: string,
    readonly size: number,
    readonly hash: string,
    readonly stream: Readable,
  ) {}
}

// 옮긴 파일 읽기 (H3b 2026-12-17). 허브 앱은 자기 허브로 내려보낸 것만 받고, Moda(작업 토큰)는 공간의 허브가 올린 것만 본다.
// 7일이 지난 것은 404 expired
@Injectable()
export class HubTransferQuery extends BaseQuery {
  /** 그림으로 보여 줄 형식과 한도 */
  private static readonly IMAGES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  private static readonly IMAGE_MAX = 5 * 1024 * 1024;

  constructor(
    db: Database,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  /** 허브 앱이 받는다 (GET api/hub/transfers/:id): 자기 허브로 내려보낸(down) 것만 */
  async content(actor: Actor, req: TransferIdInput): Promise<TransferContent> {
    const deviceId = Hub.deviceOf(actor);
    const [row] = await this.sql<TransferRow[]>`
      SELECT t.* FROM hub.transfers t JOIN hub.hubs h ON h.id = t.hub_id
       WHERE t.id = ${req.id} AND t.space_id = ${actor.requireSpace()}
         AND h.device_id = ${deviceId} AND t.direction = 'down'`;
    if (!row) throw new NotFound('옮길 파일을 찾을 수 없어요');
    HubTransfer.restore(row).assertLive(new Date());
    const stream = await this.blobs.open(row.blob_hash);
    return new TransferContent(row.mime, row.size_bytes, row.blob_hash, stream);
  }

  /** MCP hub_file: 허브가 올린(up) 파일의 내용 */
  async read(actor: Actor, req: TransferIdInput): Promise<HubFileView> {
    const row = await this.agentRow(actor, req.id, 'up');
    if (HubTransferQuery.IMAGES.includes(row.mime)) {
      if (row.size_bytes > HubTransferQuery.IMAGE_MAX)
        return new HubFileView(row, null, null, 'too_large');
      return new HubFileView(row, null, (await this.bytes(row)).toString('base64'), null);
    }
    if (!DrivePolicy.isText(row.mime)) return new HubFileView(row, null, null, 'not_text');
    if (row.size_bytes > DrivePolicy.DOC_MAX) return new HubFileView(row, null, null, 'too_large');
    return new HubFileView(row, (await this.bytes(row)).toString('utf8'), null, null);
  }

  /** 내 컴퓨터가 올렸고 아직 쓸 수 있는 것 (hub_file_keep) */
  async uploaded(actor: Actor, id: string): Promise<HubTransfer> {
    return HubTransfer.restore(await this.agentRow(actor, id, 'up'));
  }

  /** 막 쓴 줄 (서비스의 답) */
  async one(actor: Actor, id: string): Promise<HubTransferView> {
    const [row] = await this.sql<TransferRow[]>`
      SELECT * FROM hub.transfers WHERE id = ${id} AND space_id = ${actor.requireSpace()}`;
    if (!row) throw new NotFound('옮긴 파일을 찾을 수 없어요');
    return new HubTransferView(row);
  }

  /** hashes 가운데 아직 쓸 수 있는(7일 안) 옮기기가 가리키는 것 (BlobStore.registerUse) */
  async usedBlobs(actor: Actor, hashes: readonly string[]): Promise<readonly string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<{ hash: string }[]>`
      SELECT DISTINCT blob_hash AS hash FROM hub.transfers
       WHERE blob_hash = ANY(${hashes as string[]}::text[]) AND expires_at > now()`;
    return rows.map((r) => r.hash);
  }

  /** Moda가 보는 공간의 옮기기 한 줄 (방향을 맞춰 본다) */
  private async agentRow(actor: Actor, id: string, direction: 'up' | 'down'): Promise<TransferRow> {
    const spaceId = AgentActor.require(actor).spaceId;
    const [row] = await this.sql<TransferRow[]>`
      SELECT t.* FROM hub.transfers t JOIN hub.hubs h ON h.id = t.hub_id
       WHERE t.id = ${id} AND t.space_id = ${spaceId} AND t.direction = ${direction}
         AND h.owner_id IS NOT DISTINCT FROM ${actor.ownerId}::uuid`;
    if (!row) throw new NotFound('옮긴 파일을 찾을 수 없어요');
    HubTransfer.restore(row).assertLive(new Date());
    return row;
  }

  private async bytes(row: TransferRow): Promise<Buffer> {
    const parts: Buffer[] = [];
    for await (const chunk of await this.blobs.open(row.blob_hash))
      parts.push(Buffer.from(chunk as Uint8Array));
    return Buffer.concat(parts);
  }
}
