import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, BlobStore, Database, SecretBox } from '../../platform';
import { SessionRepository } from './session.repository';
import { SessionRaw } from './session-raw';

// 원본 조각을 새 서버 키로 다시 잠근다 (S1f, pnpm secret:rotate가 SecretRotation으로 부른다, docs/세션.md 4장).
// 조각마다: 트랜잭션 밖에서 열어 옛 키면 새 키로 잠가 새 파일로 저장 → 짧은 트랜잭션에서 blob_hash만 바꾼다.
// 이미 새 키인 조각은 건너뛰어 다시 돌려도 안전하다. 어느 키로도 풀리지 않는 조각이 있으면 거기서 멈춘다
// (앞의 조각은 이미 바뀌었고, 고친 뒤 다시 돌리면 이어서 된다). 옛 파일은 아무도 쓰지 않게 되어 파일 청소가 지운다
@Injectable()
export class SessionResealService extends BaseService {
  private static readonly PAGE = 200;

  constructor(
    db: Database,
    private readonly blobs: BlobStore,
    private readonly box: SecretBox,
  ) {
    super(db);
  }

  /** 다시 잠근 조각 수 */
  async resealRaw(actor: Actor): Promise<number> {
    actor.assertOwnerOrSystem();
    let done = 0;
    let after: readonly [string, number] | null = null;
    for (;;) {
      const page = await new SessionRepository(this.db.sql).chunkPage(
        after,
        SessionResealService.PAGE,
      );
      for (const chunk of page) {
        const fresh = this.box.resealBytes(await this.read(chunk.blob_hash));
        if (fresh === null) continue;
        const blob = await this.blobs.save(fresh, SessionRaw.MIME);
        const changed = await this.transaction((tx) =>
          new SessionRepository(tx).rekeyChunk(
            chunk.session_id,
            Number(chunk.from_byte),
            chunk.blob_hash,
            blob.hash,
          ),
        );
        if (changed) done++;
      }
      const last = page.at(-1);
      if (!last || page.length < SessionResealService.PAGE) return done;
      after = [last.session_id, Number(last.from_byte)];
    }
  }

  private async read(hash: string): Promise<Buffer> {
    const parts: Buffer[] = [];
    for await (const part of await this.blobs.open(hash)) parts.push(part as Buffer);
    return Buffer.concat(parts);
  }
}
