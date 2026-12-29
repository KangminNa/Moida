import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BlobStore,
  ChatTargets,
  Conflict,
  Database,
  EntityService,
  FileSniff,
  type Sql,
} from '../../platform';
import { Hub } from '../computer/hub';
import { PageShot, type PageShotPlace } from './page-shot';
import type { PageShotUploadInput } from './page-shot.input';
import { PageShotQuery } from './page-shot.query';
import { PageShotRepository } from './page-shot.repository';
import type { PageShotView } from './page-shot.view';

// 화면 사진 쓰기 (2026-12-29, docs/허브.md 5d-3장). 앱이 올린다. 어느 대화의 사진인지는 앱의 말이 아니라 스크립트의 일로 정한다
@Injectable()
export class PageShotService extends EntityService<PageShot> {
  constructor(
    db: Database,
    private readonly blobs: BlobStore,
    private readonly chats: ChatTargets,
    private readonly shots: PageShotQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): PageShotRepository {
    return new PageShotRepository(tx);
  }

  async receive(
    actor: Actor,
    req: PageShotUploadInput,
    body: AsyncIterable<Uint8Array>,
  ): Promise<PageShotView> {
    const place = await this.placeOf(actor.requireSpace(), Hub.deviceOf(actor), req.scriptId);
    const blob = await this.blobs.saveStream(
      body,
      PageShot.MAX_BYTES,
      (head) => FileSniff.mimeOf(head) ?? 'application/octet-stream',
    );
    const shot = PageShot.take(place, req.facts, blob, new Date());
    await this.transaction((tx) => this.store(tx).save(shot));
    return this.shots.one(actor, shot.id);
  }

  private async placeOf(
    spaceId: string,
    deviceId: string,
    scriptId: string,
  ): Promise<PageShotPlace> {
    const script = await this.transaction((tx) =>
      this.store(tx).scriptOf(spaceId, deviceId, scriptId),
    );
    const host = script && (await this.chats.hostOf(spaceId, script.task_id));
    if (!script || !host?.chatId)
      throw new Conflict('이 컴퓨터가 대화에서 돌린 스크립트만 사진을 남길 수 있어요').because(
        'no_chat',
      );
    return {
      space_id: spaceId,
      hub_id: script.hub_id,
      script_id: scriptId,
      chat_id: host.chatId,
      rival_id: await this.chats.rivalOf(spaceId, script.task_id),
    };
  }
}
