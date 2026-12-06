import { Injectable } from '@nestjs/common';
import type { Actor } from './actor';
import { BaseQuery } from './base-query';

// 코드를 지운 스키마(modules.json retiredSchemas: 앱 · 커뮤니티 2026-12-05 S9, 검색 2026-12-06)의 표와 기록은 남는다 (원칙 2).
// 그 표가 가리키는 파일도 남도록 BlobStore.registerUse로 이 읽기를 등록한다 (platform이 지키는 쪽, 읽기만)
@Injectable()
export class RetiredBlobsQuery extends BaseQuery {
  /** 파일을 가리키는 칸 (해시를 jsonb 목록 files 안에 두는 칸은 blobHash로) */
  static readonly COLUMNS: readonly string[] = [
    'app.apps.icon_blob_hash',
    'app.page_revisions.files',
    'app.app_code_versions.files',
    'community.app_files.blob_hash',
    'search.issue_images.blob_hash',
  ];

  /** hashes 가운데 남은 표가 가리키는 파일 */
  async usedBlobs(actor: Actor, hashes: readonly string[]): Promise<readonly string[]> {
    actor.assertOwnerOrSystem();
    const list = hashes as string[];
    const rows = await this.sql<{ hash: string }[]>`
      SELECT icon_blob_hash AS hash FROM app.apps WHERE icon_blob_hash = ANY(${list}::text[])
      UNION
      SELECT f->>'blobHash' FROM app.page_revisions r, jsonb_array_elements(r.files) f
      WHERE f->>'blobHash' = ANY(${list}::text[])
      UNION
      SELECT f->>'blobHash' FROM app.app_code_versions v, jsonb_array_elements(v.files) f
      WHERE f->>'blobHash' = ANY(${list}::text[])
      UNION
      SELECT blob_hash FROM community.app_files WHERE blob_hash = ANY(${list}::text[])
      UNION
      SELECT blob_hash FROM search.issue_images WHERE blob_hash = ANY(${list}::text[])`;
    return rows.map((row) => row.hash);
  }
}
