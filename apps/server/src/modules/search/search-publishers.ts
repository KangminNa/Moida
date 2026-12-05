import { Injectable, type OnModuleInit } from '@nestjs/common';
import { BlobStore, LetterMail, Publishers, SecretBox, type Sql } from '../platform';
import { LetterImageQuery } from './letter/letter-image.query';
import { LetterPublish } from './letter/letter-publish';

// 바깥 발행의 대상 letter (작업장 W4c, docs/작업장.md 15.3): 작업장이 관리자 승인을 본 트랜잭션에서
// 구독 메일 흐름에 회차 하나를 넣게 platform Publishers에 등록한다 (search.module이 길어지지 않게 따로).
// 발행분 회차의 그림 칸(search.issue_images.blob_hash)도 여기서 파일 쓰임으로 등록한다
@Injectable()
export class SearchPublishers implements OnModuleInit {
  constructor(
    private readonly publishers: Publishers,
    private readonly box: SecretBox,
    private readonly mail: LetterMail,
    private readonly blobs: BlobStore,
    private readonly images: LetterImageQuery,
  ) {}

  onModuleInit(): void {
    const target = (sql: Sql) => new LetterPublish(sql, this.box, this.mail);
    this.publishers.register('letter', {
      places: (sql, spaceId) => target(sql).places(spaceId),
      queue: (sql, order, now) => target(sql).queue(order, now),
      progress: (sql, spaceId, refs) => target(sql).progress(spaceId, refs),
    });
    this.blobs.registerUse(['search.issue_images.blob_hash'], (actor, hashes) =>
      this.images.usedBlobs(actor, hashes),
    );
  }
}
