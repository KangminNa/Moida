import { Injectable } from '@nestjs/common';
import { type Actor, Database, EntityService, Idempotency, type Sql } from '../../platform';
import { FileShare } from './file-share';
import type { CreateFileShareInput, EndFileShareInput } from './file-share.input';
import { FileShareQuery } from './file-share.query';
import { FileShareRepository } from './file-share.repository';
import type { FileShareView } from './file-share.view';

// 파일 공유 링크 쓰기 (2026-12-13). 관리자만 (write 기기 · AI는 안 된다: 바깥 공유는 외부 전송, 원칙 7).
// 만들기는 requestId로 한 번만, 끄기는 몇 번 불러도 같다. 답은 공개 주소가 든 View (같은 모듈의 Query로 읽는다)
@Injectable()
export class FileShareService extends EntityService<FileShare> {
  private static readonly CREATE = 'create_file_share';

  constructor(
    db: Database,
    private readonly shares: FileShareQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): FileShareRepository {
    return new FileShareRepository(tx);
  }

  /** 같은 requestId가 다시 오면 처음 만든 링크를 돌려준다. 버전은 만든 때의 것으로 고정 */
  async create(actor: Actor, req: CreateFileShareInput): Promise<FileShareView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const revision = await this.shares.shareableRevision(actor, req.fileId, req.revision);
    const id = await this.transaction(async (tx) => {
      const once = Idempotency.forActor(tx, actor, req.requestId, FileShareService.CREATE);
      const before = await once.previous();
      if (before) return String(before.id);
      const share = FileShare.open(spaceId, req.fileId, revision, req.days, new Date());
      await this.store(tx).save(share);
      await once.remember({ id: share.id });
      return share.id;
    });
    return this.shares.one(actor, id);
  }

  /** 끈다. 이미 꺼졌거나 기간이 지났어도 그대로 */
  async end(actor: Actor, req: EndFileShareInput): Promise<FileShareView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const shares = this.store(tx);
      const share = await shares.lock(spaceId, req.id);
      share.end(new Date());
      await shares.save(share);
    });
    return this.shares.one(actor, req.id);
  }
}
