import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';

// 세션 읽기 (S1b). 지금은 파일 청소가 묻는 원본 조각의 해시뿐이다 (보기 · 당겨 쓰기는 S1c · S1d)
@Injectable()
export class SessionQuery extends BaseQuery {
  async usedBlobs(actor: Actor, hashes: readonly string[]): Promise<readonly string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql`
      SELECT DISTINCT blob_hash AS hash FROM session.raw_chunks
       WHERE blob_hash = ANY(${hashes as string[]}::text[])`;
    return rows.map((row) => String(row.hash));
  }
}
