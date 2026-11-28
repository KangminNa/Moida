import { buffer } from 'node:stream/consumers';
import { Injectable, Logger } from '@nestjs/common';
import { type Actor, ArchiveFile, BaseQuery, BlobStore, Database, NotFound } from '../../platform';
import { App } from '../app/app';
import type { PageRow } from '../blog.tables';
import { Page } from './page';
import { PageFiles } from './page-files';

/** 보관 파일로 쓰는 페이지 한 줄: 페이지의 칸, 보이는 판의 파일 목록, 든 앱이 공개인가 */
interface ArchivedPage extends PageRow {
  files: unknown;
  app_public: boolean | null;
}

// AI가 만든 페이지의 보관 파일 (2026-11-28, docs/보관형식.md): blog/pages/<이름>.yml(제목 · 공개 여부 · 방향 · 앱 · 메뉴)과
// 보이는 판의 파일 blog/pages/<이름>/<파일>(이름 순서). 지난 판 · 확인 대기 판은 싣지 않는다 (앱 코드와 같다).
// 공개 저장소로는 공개 페이지 가운데 앱 밖이거나 공개 앱에 든 것만 나간다. 디스크에 없는 파일은 사진처럼 빼고 로그를 남긴다
@Injectable()
export class PageArchiveQuery extends BaseQuery {
  private readonly logger = new Logger('보관 파일');

  constructor(
    db: Database,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  async files(actor: Actor): Promise<ArchiveFile[]> {
    const rows = await this.sql<ArchivedPage[]>`
      SELECT p.*, r.files, a.visibility = ${App.PUBLIC} AS app_public
      FROM blog.pages p
      JOIN blog.page_revisions r ON r.page_id = p.id AND r.seq = p.current_seq
      LEFT JOIN blog.apps a ON a.id = p.app_id
      WHERE ${actor.spaceId === null ? this.sql`TRUE` : this.sql`p.space_id = ${actor.spaceId}`}
      ORDER BY p.name`;
    const files: ArchiveFile[] = [];
    for (const page of rows) {
      const open =
        page.visibility === Page.PUBLIC && (page.app_id === null || page.app_public === true);
      const keep = (file: ArchiveFile) => files.push(open ? file : file.keptPrivate());
      keep(
        ArchiveFile.yamlList(`blog/pages/${page.name}.yml`, [
          {
            moida_id: page.id,
            name: page.name,
            title: page.title,
            visibility: page.visibility,
            direction: page.direction,
            ...(page.app_id === null ? {} : { moida_app: page.app_id }),
            ...(page.menu_id === null ? {} : { moida_menu: page.menu_id }),
          },
        ]),
      );
      const entries = [...PageFiles.of(page.files).toJSON()].sort((a, b) =>
        a.name < b.name ? -1 : 1,
      );
      for (const entry of entries) {
        try {
          const body = await buffer(await this.blobs.open(entry.blobHash));
          keep(ArchiveFile.bytes(`blog/pages/${page.name}/${entry.name}`, body));
        } catch (error) {
          if (!(error instanceof NotFound)) throw error;
          this.logger.warn(`디스크에 없어 페이지 파일을 뺐어요: ${page.name}/${entry.name}`);
        }
      }
    }
    return files;
  }
}
