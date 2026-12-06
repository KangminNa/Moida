import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  type Actor,
  ArchiveFile,
  ArchiveQuery,
  type ArchiveRow,
  ArchiveTable,
  BaseQuery,
  BlobStore,
  Database,
} from '../../platform';
import { WorkshopRestore } from './workshop-restore';

// workshop의 보관 파일 (작업장 W5, docs/보관형식.md): 표마다 JSON 하나(WorkshopRestore.SPECS의 표들)와
// 버전 · 카드뉴스 장이 가리키는 파일(workshop/files/<sha256>, 열 때 읽어 흘려 보낸다).
// 결과물은 모든 버전을 싣는다 (비교 · 핀 댓글 · 발행 계획이 버전 id를 가리킨다). 댓글도 싣는다 (2026-12-06 사용자 결정).
// 다른 모듈의 것을 가리키는 칸(프로젝트 · 일 · 결과물)과 싣지 않는 표를 가리키는 칸(제안 · 검토)은 비운다
@Injectable()
export class WorkshopArchiveQuery extends BaseQuery implements OnModuleInit {
  constructor(
    db: Database,
    private readonly archive: ArchiveQuery,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  onModuleInit(): void {
    this.archive.register('workshop', (actor) => this.files(actor));
    this.archive.registerRestore('workshop', (files) => WorkshopRestore.read(files));
  }

  async files(actor: Actor): Promise<readonly ArchiveFile[]> {
    const sp = actor.spaceId;
    const space = (alias: string) =>
      sp === null ? this.sql`TRUE` : this.sql`${this.sql(`${alias}.space_id`)} = ${sp}`;
    const file = async (name: string, rows: Promise<{ row: ArchiveRow }[]>) =>
      ArchiveTable.file(
        `workshop/${name}.json`,
        (await rows).map((r) => r.row),
      );
    const tables = [
      await file(
        'templates',
        this.sql`SELECT (to_jsonb(t) - 'space_id') || '{"project_id": null}'::jsonb AS row
          FROM workshop.templates t WHERE ${space('t')} ORDER BY t.id`,
      ),
      await file(
        'template_versions',
        this.sql`SELECT to_jsonb(v) || '{"proposal_id": null}'::jsonb AS row
          FROM workshop.template_versions v JOIN workshop.templates t ON t.id = v.template_id
          WHERE ${space('t')} ORDER BY v.id`,
      ),
      await file(
        'rooms',
        this.sql`SELECT (to_jsonb(r) - 'space_id') || '{"project_id": null}'::jsonb AS row
          FROM workshop.rooms r WHERE ${space('r')} ORDER BY r.id`,
      ),
      await file(
        'room_templates',
        this.sql`SELECT to_jsonb(x) - 'space_id' AS row FROM workshop.room_templates x
          WHERE ${space('x')} ORDER BY x.room_id, x.template_id`,
      ),
      await file(
        'brief_lines',
        this.sql`SELECT (to_jsonb(b) - 'space_id') || '{"task_id": null}'::jsonb AS row
          FROM workshop.brief_lines b WHERE ${space('b')} ORDER BY b.id`,
      ),
      await file(
        'items',
        this.sql`SELECT to_jsonb(i) - 'space_id' AS row FROM workshop.items i
          WHERE ${space('i')} ORDER BY i.id`,
      ),
      await file(
        'item_versions',
        this.sql`SELECT to_jsonb(v) || '{"output_id": null}'::jsonb AS row
          FROM workshop.item_versions v JOIN workshop.items i ON i.id = v.item_id
          WHERE ${space('i')} ORDER BY v.id`,
      ),
      await file(
        'card_pages',
        this.sql`SELECT to_jsonb(p) AS row FROM workshop.card_pages p
          JOIN workshop.item_versions v ON v.id = p.item_version_id JOIN workshop.items i ON i.id = v.item_id
          WHERE ${space('i')} ORDER BY p.id`,
      ),
      await file(
        'version_checks',
        this.sql`SELECT to_jsonb(c) - 'space_id' AS row FROM workshop.version_checks c
          WHERE ${space('c')} ORDER BY c.id`,
      ),
      await file(
        'comments',
        this.sql`SELECT (to_jsonb(c) - 'space_id') || '{"review_id": null}'::jsonb AS row
          FROM workshop.comments c WHERE ${space('c')} ORDER BY c.id`,
      ),
      // 넘김 (H): 넘긴 에이전트 id는 task의 것이라 비운다
      await file(
        'handoffs',
        this.sql`SELECT (to_jsonb(h) - 'space_id') || '{"by_id": null}'::jsonb AS row
          FROM workshop.handoffs h WHERE ${space('h')} ORDER BY h.id`,
      ),
    ];
    return [...tables, ...(await this.blobFiles(sp))];
  }

  /** 버전 · 장이 가리키는 파일: 해시마다 하나, 열 때 읽는다.
   *  카드뉴스 버전의 bytes는 모든 장의 합이라 그 파일(첫 장)의 크기는 card_pages에서 센다 */
  private async blobFiles(spaceId: string | null): Promise<ArchiveFile[]> {
    const inSpace = spaceId === null ? this.sql`TRUE` : this.sql`i.space_id = ${spaceId}`;
    const rows = await this.sql<{ hash: string; bytes: number }[]>`
      SELECT DISTINCT ON (hash) hash, bytes FROM (
        SELECT v.blob_hash AS hash, v.bytes FROM workshop.item_versions v
          JOIN workshop.items i ON i.id = v.item_id WHERE ${inSpace} AND v.blob_hash IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM workshop.card_pages p WHERE p.item_version_id = v.id)
        UNION ALL
        SELECT v.source_blob_hash, v.source_bytes FROM workshop.item_versions v
          JOIN workshop.items i ON i.id = v.item_id WHERE ${inSpace} AND v.source_blob_hash IS NOT NULL
        UNION ALL
        SELECT p.blob_hash, p.bytes FROM workshop.card_pages p
          JOIN workshop.item_versions v ON v.id = p.item_version_id
          JOIN workshop.items i ON i.id = v.item_id WHERE ${inSpace}
      ) f ORDER BY hash`;
    return rows.map((r) =>
      ArchiveFile.stream(`${WorkshopRestore.FILES}${r.hash}`, Number(r.bytes), () =>
        this.blobs.open(r.hash),
      ),
    );
  }
}
