import { Injectable } from '@nestjs/common';
import {
  AdoptFileInput,
  DriveFileService,
  type DriveFileView,
  DrivePolicy,
  DriveQuery,
} from '../../drive';
import {
  type Actor,
  AgentActor,
  type Blob,
  BlobStore,
  Conflict,
  Database,
  EntityService,
  FileSniff,
  NotFound,
  type Sql,
} from '../../platform';
import { Hub } from '../computer/hub';
import { HubQuery } from '../computer/hub.query';
import { HubTransfer } from './hub-transfer';
import type {
  HubFileKeepInput,
  HubFileOfferInput,
  TransferUploadInput,
} from './hub-transfer.input';
import { HubTransferQuery } from './hub-transfer.query';
import { HubTransferRepository } from './hub-transfer.repository';
import type { HubTransferView } from './hub-transfer.view';

// 옮기기 쓰기 (H3b 2026-12-17, docs/허브.md 8i장). 내용은 트랜잭션 밖에서 흘려 받아(BlobStore.saveStream) 저장하고,
// 짧은 트랜잭션에서 줄만 남긴다. 파일 메뉴(drive)와는 drive의 공개 길로만 잇는다:
//   올린 것 → 파일: hub_file_keep이 drive의 adopt를 부른다 (drive가 자기 트랜잭션 · 기록 알림. 승인 없음, drive_put과 같다)
//   파일 → 허브: hub_file_offer가 drive의 버전을 읽어 down 줄을 만든다 (받는 것은 스크립트의 files.receive, 쓰기 권한은 허브가 본다)
@Injectable()
export class HubTransferService extends EntityService<HubTransfer> {
  constructor(
    db: Database,
    private readonly blobs: BlobStore,
    private readonly transfers: HubTransferQuery,
    private readonly hubs: HubQuery,
    private readonly driveFiles: DriveFileService,
    private readonly driveQuery: DriveQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): HubTransferRepository {
    return new HubTransferRepository(tx);
  }

  /**
   * 허브 앱이 올린다 (스크립트의 files.send). 그 허브의 끝나지 않은 스크립트일 때만:
   * 받기 전에 한 번, 받은 뒤 잠근 채 한 번 더 본다 (끝난 스크립트면 409 script_ended)
   */
  async receive(
    actor: Actor,
    req: TransferUploadInput,
    body: AsyncIterable<Uint8Array>,
  ): Promise<HubTransferView> {
    const deviceId = Hub.deviceOf(actor);
    const spaceId = actor.requireSpace();
    const name = HubTransfer.nameOf(req.name);
    if (req.size !== null) HubTransfer.assertSize(req.size);
    await this.transaction(async (tx) =>
      this.openHub(this.store(tx), spaceId, deviceId, req, false),
    );
    const blob = await this.blobs.saveStream(
      body,
      HubTransfer.MAX_BYTES,
      (head) => DrivePolicy.mimeOf(name, FileSniff.mimeOf(head)),
      req.sha256,
    );
    const id = await this.transaction(async (tx) => {
      const repo = this.store(tx);
      const hubId = await this.openHub(repo, spaceId, deviceId, req, true);
      const transfer = HubTransfer.up(spaceId, hubId, req.scriptId, name, blob, new Date());
      await repo.save(transfer);
      return transfer.id;
    });
    return this.transfers.one(actor, id);
  }

  /** MCP hub_file_offer: 파일 메뉴의 파일(버전)을 허브로 내려보낼 준비. 같은 request_id는 처음 것 */
  async offer(actor: Actor, req: HubFileOfferInput): Promise<HubTransferView> {
    const spaceId = AgentActor.require(actor).spaceId;
    await this.hubs.one(actor, req.hubId);
    const source = await this.driveQuery.blobOf(actor, req.file);
    const blob =
      source.hash === null
        ? await this.blobs.save(Buffer.from(source.body ?? '', 'utf8'), source.mime)
        : await this.found(source.hash);
    HubTransfer.assertSize(blob.size);
    const id = await this.transaction(async (tx) => {
      const repo = this.store(tx);
      const sent = await repo.sent(req.hubId, req.requestId);
      if (sent) {
        sent.assertResent(blob.hash);
        return sent.id;
      }
      const transfer = HubTransfer.down(
        spaceId,
        req.hubId,
        req.requestId,
        source.name,
        blob,
        new Date(),
      );
      await repo.save(transfer);
      return transfer.id;
    });
    return this.transfers.one(actor, id);
  }

  /** MCP hub_file_keep: 허브가 올린 파일을 Moda의 파일로 파일 메뉴에 남긴다 (drive가 쓴다) */
  async keep(actor: Actor, req: HubFileKeepInput): Promise<DriveFileView> {
    const spaceId = AgentActor.require(actor).spaceId;
    const transfer = await this.transaction(async (tx) =>
      this.store(tx).load(spaceId, req.transferId),
    );
    transfer.assertUp();
    transfer.assertLive(new Date());
    const { name, hash } = transfer.keepAs(req.name);
    const blob = await this.found(hash);
    const adopt = AdoptFileInput.of(
      { requestId: req.requestId, folderId: req.folderId, projectId: req.projectId, name },
      blob,
    );
    return this.driveFiles.adopt(actor, adopt);
  }

  private async openHub(
    repo: HubTransferRepository,
    spaceId: string,
    deviceId: string,
    req: TransferUploadInput,
    lock: boolean,
  ): Promise<string> {
    const hubId = await repo.openScriptHub(spaceId, deviceId, req.scriptId, lock);
    if (hubId === null)
      throw new Conflict('도는 스크립트에서만 올릴 수 있어요').because('script_ended');
    return hubId;
  }

  private async found(hash: string): Promise<Blob> {
    const blob = await this.blobs.find(hash);
    if (!blob) throw new NotFound('파일 내용을 찾을 수 없어요');
    return blob;
  }
}
