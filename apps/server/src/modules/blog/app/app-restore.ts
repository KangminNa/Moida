import { createHash } from 'node:crypto';
import {
  ArchiveBlob,
  type ArchiveFile,
  ArchivePart,
  ArchiveRecord,
  RuleViolation,
  type Sql,
} from '../../platform';
import { RestoredAppCode } from '../app-code/restored-app-code';
import type { PageRevisionNew, PageRow } from '../blog.tables';
import { RestoredPage } from '../page/restored-page';
import { ImagePolicy } from './image.policy';
import { RestoredApp } from './restored-app';

// 복원에서 blog의 몫: 앱, 앱 코드(blog/apps/<주소>/code/, 버전 1이 된다), 페이지, 앱 아이콘.
// 이벤트를 남기지 않는다: 플러그인과 에이전트가 할 일이 생기지 않는다.
// 2026-12-02 전(Moida 2 S5c)의 백업에 든 글 · 메뉴 · 호 · 글 사진은 읽고 넘긴다 (블로그 → 앱: 글은 앱 표의 줄이고 옮기지 않는다, D2)
export class AppRestore extends ArchivePart {
  private static readonly APP = /^blog\/apps\/[^/]+\.yml$/;
  private static readonly PHOTO = /^assets\/([0-9a-f]{64})\.([a-z0-9]+)$/;
  /** 옛 백업의 글 · 메뉴 · 호 */
  private static readonly RETIRED = [
    /^blog\/posts\/.+\.md$/,
    /^blog\/apps\/[^/]+\/menus\.yml$/,
    /^blog\/apps\/[^/]+\/issues\/.+\.yml$/,
  ];

  private constructor(
    private readonly apps: readonly RestoredApp[],
    private readonly icons: ReadonlyMap<string, ArchiveBlob>,
    /** 앱 주소마다 백업 때 보이던 코드 */
    private readonly codes: ReadonlyMap<string, RestoredAppCode>,
    private readonly pages: readonly RestoredPage[],
    /** 넘긴 옛 글 · 메뉴 · 호 파일 수 */
    private readonly skipped: number,
  ) {
    super();
  }

  static read(files: readonly ArchiveFile[]): AppRestore {
    const apps: RestoredApp[] = [];
    const photos = new Map<string, ArchiveBlob>();
    const code: ArchiveFile[] = [];
    const pageRecords: ArchiveRecord[] = [];
    const pageFiles: ArchiveFile[] = [];
    let skipped = 0;
    for (const file of files) {
      if (AppRestore.APP.test(file.path)) {
        for (const record of ArchiveRecord.listOfYaml(file.path, AppRestore.textOf(file)))
          apps.push(RestoredApp.read(record));
      } else if (RestoredAppCode.PATH.test(file.path)) {
        code.push(file);
      } else if (RestoredPage.META.test(file.path)) {
        pageRecords.push(...ArchiveRecord.listOfYaml(file.path, AppRestore.textOf(file)));
      } else if (RestoredPage.FILE.test(file.path)) {
        pageFiles.push(file);
      } else if (AppRestore.RETIRED.some((re) => re.test(file.path))) {
        skipped++;
      } else if (file.path.startsWith('assets/')) {
        const [hash, blob] = AppRestore.photo(file);
        photos.set(hash, blob);
      } else if (file.path.startsWith('blog/')) {
        throw new RuleViolation(`모르는 파일이에요: ${file.path}`);
      }
    }
    AppRestore.assertUnique(
      apps.map((a) => a.id),
      '앱 id',
    );
    AppRestore.assertUnique(
      apps.map((a) => a.slug),
      '앱 주소',
    );
    if (apps.filter((a) => a.home).length > 1)
      throw new RuleViolation('첫 화면으로 고정한 앱이 둘 이상이에요');
    const pages = AppRestore.pagesOf(pageRecords, pageFiles, new Set(apps.map((a) => a.id)));
    const codes = RestoredAppCode.read(code);
    const slugs = new Set(apps.map((a) => a.slug));
    for (const slug of codes.keys())
      if (!slugs.has(slug)) throw new RuleViolation(`없는 앱의 코드예요: blog/apps/${slug}/code/`);
    // 앱 아이콘으로 쓰이는 사진만 (글 사진은 글과 함께 넘긴다)
    const used = new Set(apps.flatMap((a) => (a.icon === null ? [] : [a.icon])));
    const icons = new Map([...photos].filter(([hash]) => used.has(hash)));
    return new AppRestore(apps, icons, codes, pages, skipped + (photos.size - icons.size));
  }

  private static pagesOf(
    records: readonly ArchiveRecord[],
    files: readonly ArchiveFile[],
    appIds: ReadonlySet<string>,
  ): RestoredPage[] {
    const groups = new Map<string, ArchiveFile[]>();
    for (const file of files) {
      const name = RestoredPage.FILE.exec(file.path)?.[1] ?? '';
      groups.set(name, [...(groups.get(name) ?? []), file]);
    }
    const pages = records.map((r) => RestoredPage.read(r, groups.get(r.text('name')) ?? []));
    const named = new Set(pages.map((p) => p.name));
    for (const name of groups.keys())
      if (!named.has(name))
        throw new RuleViolation(`없는 페이지의 파일이에요: blog/pages/${name}/`);
    AppRestore.assertUnique(
      pages.map((p) => p.id),
      '페이지 id',
    );
    AppRestore.assertUnique(
      pages.map((p) => p.name),
      '페이지 이름',
    );
    for (const page of pages)
      if (page.appId !== null && !appIds.has(page.appId))
        throw new RuleViolation(`페이지 ${page.name}: 없는 앱이에요`);
    return pages;
  }

  /** 이름이 곧 내용의 해시인지, 파일의 앞부분이 확장자와 같은 사진인지 본다. SVG 같은 다른 형식은 들어오지 못한다 */
  private static photo(file: ArchiveFile): readonly [string, ArchiveBlob] {
    const [, hash = '', extension] = AppRestore.PHOTO.exec(file.path) ?? [];
    if (!hash) throw new RuleViolation(`모르는 파일이에요: ${file.path}`);
    if (createHash('sha256').update(file.body).digest('hex') !== hash)
      throw new RuleViolation(`${file.path}: 내용이 파일 이름의 해시와 달라요`);
    const mime = ImagePolicy.mimeOf(file.body);
    if (!mime || ImagePolicy.EXTENSIONS[mime] !== extension)
      throw new RuleViolation(`${file.path}: 확장자와 다른 형식의 파일이에요`);
    return [hash, new ArchiveBlob(file.body, mime)];
  }

  get counts(): ReadonlyMap<string, number> {
    return AppRestore.present([
      ['앱', this.apps.length],
      ['앱 코드', this.codes.size],
      ['페이지', this.pages.length],
      ['사진', this.icons.size],
    ]);
  }

  override get blobs(): readonly ArchiveBlob[] {
    return [
      ...this.icons.values(),
      ...[...this.codes.values()].flatMap((c) => c.blobs),
      ...this.pages.flatMap((p) => p.blobs),
    ];
  }

  override get notes(): readonly string[] {
    const lost = this.apps.filter((a) => a.icon !== null && !this.icons.has(a.icon)).length;
    return [
      ...(lost > 0 ? [`앱이 쓰는데 묶음에 없는 아이콘 ${lost}개는 빠져요`] : []),
      ...(this.skipped > 0
        ? [
            `옛 글 · 메뉴 · 호 · 글 사진 파일 ${this.skipped}개는 넘겨요 (글은 앱 표의 줄이 되었어요)`,
          ]
        : []),
    ];
  }

  /** 있는 앱 · 페이지의 수 (주소를 차지한다). 끝날 때까지 새 앱 · 페이지가 끼어들지 못하게 잠근다 */
  async existing(tx: Sql): Promise<ReadonlyMap<string, number>> {
    await tx`LOCK TABLE blog.apps, blog.pages IN SHARE ROW EXCLUSIVE MODE`;
    const [row] = await tx<{ apps: number; pages: number }[]>`
      SELECT (SELECT count(*)::int FROM blog.apps) AS apps, (SELECT count(*)::int FROM blog.pages) AS pages`;
    return AppRestore.present([
      ['앱', Number(row?.apps)],
      ['페이지', Number(row?.pages)],
    ]);
  }

  async write(tx: Sql, spaceId: string): Promise<readonly string[]> {
    for (const app of this.apps) {
      const icon = app.icon !== null && this.icons.has(app.icon) ? app.icon : null;
      const row = app.rowIn(spaceId, icon);
      const code = this.codes.get(app.slug) ?? null;
      const shown = code === null ? row : { ...row, ...code.shown };
      await tx`INSERT INTO blog.apps ${tx(shown as never)}`;
      if (code === null) continue;
      const version = code.versionRow(app.id, spaceId);
      await tx`INSERT INTO blog.app_code_versions ${tx(version as never)}`;
    }
    for (const page of this.pages) {
      const row: PageRow = page.rowIn(spaceId);
      const revision: PageRevisionNew = page.revision();
      await tx`INSERT INTO blog.pages ${tx(row as never)}`;
      await tx`INSERT INTO blog.page_revisions ${tx(revision as never)}`;
    }
    return [];
  }
}
