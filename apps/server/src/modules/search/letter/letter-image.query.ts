import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, BlobStore, Database, NotFound, SecretBox } from '../../platform';
import { issueImages } from '../search.schema';
import type { LetterImageInput } from './letter.input';
import { LetterImageToken } from './letter-image-token.policy';

/** 내려줄 그림 한 장 (PNG) */
export class LetterImage {
  constructor(
    readonly size: number,
    readonly stream: Readable,
  ) {}
}

// 발행분 회차의 그림 (작업장 W4c, docs/작업장.md 15.3): 메일의 "그림: n장" 링크로 연다.
// 요청자가 없는 읽기다: 서명한 링크 자체가 그 회차의 그 장 하나의 허락이라 Actor 대신 서명을 확인한다 (해지 링크와 같은 방식)
@Injectable()
export class LetterImageQuery extends BaseQuery {
  private readonly tokens: LetterImageToken;

  constructor(
    db: Database,
    box: SecretBox,
    private readonly blobs: BlobStore,
  ) {
    super(db);
    this.tokens = new LetterImageToken(box);
  }

  async open(req: LetterImageInput): Promise<LetterImage> {
    const at = this.tokens.open(req.token);
    const row =
      at === null ? null : await this.row(issueImages, { issue_id: at.issueId, page: at.page });
    const blob = row ? await this.blobs.find(row.blob_hash) : null;
    if (!row || !blob) throw new NotFound('없는 그림이에요');
    return new LetterImage(blob.size, await this.blobs.open(row.blob_hash));
  }

  /** 넘긴 해시 중 발행분 회차의 그림이 가리키는 것 (platform BlobSweepJob) */
  async usedBlobs(actor: Actor, hashes: readonly string[]): Promise<readonly string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<{ hash: string }[]>`
      SELECT DISTINCT blob_hash AS hash FROM search.issue_images
      WHERE blob_hash = ANY(${hashes as string[]}::text[])`;
    return rows.map((r) => r.hash);
  }
}
