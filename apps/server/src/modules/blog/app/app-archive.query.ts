import { buffer } from 'node:stream/consumers';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  type Actor,
  ArchiveFile,
  ArchiveQuery,
  BaseQuery,
  BlobStore,
  Database,
  NotFound,
} from '../../platform';
import { AppCodeQuery } from '../app-code/app-code.query';
import type { AppRow } from '../blog.tables';
import { PageArchiveQuery } from '../page/page-archive.query';
import { App } from './app';
import { AppRestore } from './app-restore';
import { ImagePolicy } from './image.policy';

// 앱의 보관 파일 (docs/보관형식.md): 앱 blog/apps/<주소>.yml과 보이는 코드 blog/apps/<주소>/code/<파일>(스토어 1-6c),
// AI가 만든 페이지(PageArchiveQuery), 앱 아이콘 assets/<sha256>.<확장자>. 공개 저장소에는 공개 앱(과 그 코드 · 아이콘)만.
// 글 · 메뉴 · 호는 2026-12-02(Moida 2 S5c, 블로그 → 앱)에 없앴다: 글은 앱 표의 줄이라 앱 데이터 내보내기에 든다
@Injectable()
export class AppArchiveQuery extends BaseQuery implements OnModuleInit {
  private readonly logger = new Logger('보관 파일');

  constructor(
    db: Database,
    private readonly archive: ArchiveQuery,
    private readonly blobs: BlobStore,
    private readonly code: AppCodeQuery,
    private readonly pages: PageArchiveQuery,
  ) {
    super(db);
  }

  onModuleInit(): void {
    this.archive.register('blog', (actor) => this.files(actor));
    this.archive.registerRestore('blog', (files) => AppRestore.read(files), ['vault']);
  }

  async files(actor: Actor): Promise<readonly ArchiveFile[]> {
    const apps = await this.sql<AppRow[]>`
      SELECT * FROM blog.apps
      WHERE ${actor.spaceId === null ? this.sql`TRUE` : this.sql`space_id = ${actor.spaceId}`}
      ORDER BY sort, created_at, id`;
    return [
      ...AppArchiveQuery.apps(apps),
      ...(await this.appCode(actor, apps)),
      ...(await this.pages.files(actor)),
      ...(await this.icons(apps)),
    ];
  }

  /** 앱 하나에 파일 하나: 비공개 앱은 공개 저장소로 보내지 않는다 */
  private static apps(rows: readonly AppRow[]): ArchiveFile[] {
    return rows.map((r) => {
      const file = ArchiveFile.yamlList(`blog/apps/${r.slug}.yml`, [
        {
          moida_id: r.id,
          kind: r.kind,
          name: r.name,
          slug: r.slug,
          description: r.description,
          visibility: r.visibility,
          sort: r.sort,
          ...(r.icon_blob_hash === null ? {} : { icon: r.icon_blob_hash }),
          // 첫 화면 고정 (스토어 2단계)만 싣는다. 편집 방침은 공개 저장소로 갈 수 있어 싣지 않는다
          ...(r.home ? { home: true } : {}),
        },
      ]);
      return r.visibility === App.PUBLIC ? file : file.keptPrivate();
    });
  }

  /**
   * 앱마다 방문자에게 보이는 버전의 코드 (시작 코드를 쓰는 앱은 없다). 확인 대기 · 지난 버전은 싣지 않는다.
   * 디스크에 없는 파일은 빼고 로그를 남긴다 (복원이 묶음 규칙으로 다시 본다)
   */
  private async appCode(actor: Actor, apps: readonly AppRow[]): Promise<ArchiveFile[]> {
    const files: ArchiveFile[] = [];
    for (const app of apps) {
      if (app.code_seq === null) continue;
      const code = await this.code.filesOf(actor, app, app.code_seq);
      // 이름 순서로: 복원한 버전을 다시 내보내도 같은 차례가 되게
      const names = code.files
        .toJSON()
        .map((f) => f.name)
        .sort();
      for (const name of names) {
        try {
          const body = await buffer(await this.code.open(actor, code, name));
          const file = ArchiveFile.bytes(`blog/apps/${app.slug}/code/${name}`, body);
          files.push(app.visibility === App.PUBLIC ? file : file.keptPrivate());
        } catch (error) {
          if (!(error instanceof NotFound)) throw error;
          this.logger.warn(`디스크에 없어 앱 코드 파일을 뺐어요: ${app.slug}/${name}`);
        }
      }
    }
    return files;
  }

  /** 앱 아이콘. 공개 앱의 아이콘으로 쓰인 것만 공개 저장소로. 디스크에 없는 파일 하나로 백업 전체를 막지 않는다 */
  private async icons(apps: readonly AppRow[]): Promise<ArchiveFile[]> {
    const open = new Map<string, boolean>();
    for (const app of apps)
      if (app.icon_blob_hash !== null)
        open.set(
          app.icon_blob_hash,
          (open.get(app.icon_blob_hash) ?? false) || app.visibility === App.PUBLIC,
        );
    const files: ArchiveFile[] = [];
    for (const hash of [...open.keys()].sort()) {
      const blob = await this.blobs.find(hash);
      const extension = blob && ImagePolicy.EXTENSIONS[blob.mime];
      if (!extension) {
        this.logger.warn(`형식을 몰라 아이콘을 뺐어요: ${hash} (${blob?.mime ?? '정보 없음'})`);
        continue;
      }
      try {
        const file = ArchiveFile.bytes(
          `assets/${hash}.${extension}`,
          await buffer(await this.blobs.open(hash)),
        );
        files.push(open.get(hash) ? file : file.keptPrivate());
      } catch (error) {
        if (!(error instanceof NotFound)) throw error;
        this.logger.warn(`디스크에 없어 아이콘을 뺐어요: ${hash}`);
      }
    }
    return files;
  }
}
