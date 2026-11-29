import { createHash } from 'node:crypto';
import {
  ArchiveBlob,
  type ArchiveFile,
  type ArchiveRecord,
  BaseEntity,
  RuleViolation,
} from '../../platform';
import { PAGE_VISIBILITY, type PageRevisionNew, type PageRow } from '../blog.tables';
import { SlugPolicy } from '../post/slug.policy';
import { Page } from './page';
import { type PageFileEntry, PageFiles } from './page-files';

/**
 * AI가 만든 페이지 하나 (2026-11-28, docs/보관형식.md): blog/pages/<이름>.yml(제목 · 공개 여부 · 방향 · 앱 · 메뉴)과
 * blog/pages/<이름>/<파일>(백업 때 보이던 판). 복원하면 판 1이 되어 바로 보인다. 지난 판 · 확인 대기 판은 싣지 않는다.
 * 파일은 AI가 만든 것이라 믿지 않는다: 만들기 작업이 판을 붙일 때와 같은 목록 규칙(PageFiles)을 지나야 들어온다
 */
export class RestoredPage extends BaseEntity {
  static readonly META = /^blog\/pages\/([^/]+)\.yml$/;
  static readonly FILE = /^blog\/pages\/([^/]+)\/(.+)$/;
  /** 복원한 판의 요청 글 (판 목록에 보인다) */
  private static readonly NOTE = '백업에서 복원';
  private static readonly NAME_MAX = 80;
  private static readonly KNOWN: ReadonlySet<string> = new Set([
    'moida_id',
    'name',
    'title',
    'visibility',
    'direction',
    'moida_app',
    'moida_menu',
  ]);

  private constructor(
    private readonly fields: Omit<PageRow, 'space_id' | 'version'>,
    private readonly files: PageFiles,
    readonly blobs: readonly ArchiveBlob[],
  ) {
    super(fields.id, 1);
  }

  /** 앞부분(yml 항목 하나)과 그 이름 폴더의 파일들 */
  static read(record: ArchiveRecord, group: readonly ArchiveFile[]): RestoredPage {
    const unknown = Object.keys(record.unknownKeys(RestoredPage.KNOWN));
    if (unknown.length > 0)
      throw record.problem(`페이지 파일에는 모르는 키를 둘 수 없어요: ${unknown.join(', ')}`);
    const name = record.attempt(() => SlugPolicy.check(record.text('name')));
    if (name.length > RestoredPage.NAME_MAX)
      throw record.problem(`페이지 이름은 ${RestoredPage.NAME_MAX}자까지예요`);
    const direction = record.optionalText('direction') ?? '';
    if (direction.length > Page.DIRECTION_MAX)
      throw record.problem(`방향은 ${Page.DIRECTION_MAX}자까지예요`);
    const appId = record.optionalId('moida_app');
    const menuId = record.optionalId('moida_menu');
    if (menuId !== null && appId === null) throw record.problem('메뉴에 올린 페이지는 앱에 들어요');
    const at = record.createdAt;
    const opened = Page.open('', name, record.text('title'), at).unsaved as PageRow;
    const [files, blobs] = RestoredPage.filesOf(name, group);
    return new RestoredPage(
      {
        ...opened,
        id: record.id(),
        visibility: record.oneOf('visibility', PAGE_VISIBILITY),
        direction,
        current_seq: 1,
        revisions: 1,
        pending_seq: null,
        app_id: appId,
        menu_id: menuId,
      },
      files,
      blobs,
    );
  }

  /** 페이지 파일의 목록과 내용. 형식은 이름의 확장자로만 정한다 (판을 붙일 때와 같다) */
  private static filesOf(
    name: string,
    group: readonly ArchiveFile[],
  ): readonly [PageFiles, readonly ArchiveBlob[]] {
    const entries: PageFileEntry[] = [];
    const blobs: ArchiveBlob[] = [];
    for (const file of group) {
      const fileName = RestoredPage.FILE.exec(file.path)?.[2] ?? '';
      const mime = PageFiles.typeOf(fileName);
      const blobHash = createHash('sha256').update(file.body).digest('hex');
      entries.push({ name: fileName, blobHash, mime, sizeBytes: file.body.length });
      blobs.push(new ArchiveBlob(file.body, mime));
    }
    try {
      return [PageFiles.of(entries.sort((a, b) => (a.name < b.name ? -1 : 1))), blobs];
    } catch (error) {
      if (error instanceof RuleViolation)
        throw new RuleViolation(`페이지 ${name}: ${error.message}`);
      throw error;
    }
  }

  get name(): string {
    return this.fields.name;
  }

  get appId(): string | null {
    return this.fields.app_id;
  }

  get menuId(): string | null {
    return this.fields.menu_id;
  }

  rowIn(spaceId: string): PageRow {
    return { ...this.fields, space_id: spaceId, version: 1 };
  }

  /** 판 1. 만든 작업 · 실행이 없으니 새 id를 값으로 둔다 (task와 외래키가 없는 값이다) */
  revision(): PageRevisionNew {
    return {
      id: BaseEntity.newId(),
      page_id: this.id,
      seq: 1,
      files: this.files.toJSON(),
      task_id: BaseEntity.newId(),
      run_id: BaseEntity.newId(),
      note: RestoredPage.NOTE,
    };
  }
}
