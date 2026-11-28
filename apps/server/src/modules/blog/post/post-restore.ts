import { createHash } from 'node:crypto';
import {
  ArchiveBlob,
  ArchiveFile,
  ArchivePart,
  ArchiveQuery,
  ArchiveRecord,
  RuleViolation,
  type Sql,
} from '../../platform';
import { RestoredApp } from '../app/restored-app';
import { RestoredAppCode } from '../app-code/restored-app-code';
import { ImagePolicy } from '../asset/image.policy';
import { RestoredPage } from '../page/restored-page';
import { PostRestoreRepository } from './post-restore.repository';
import { RestoredPlaces } from './restored-places';
import { RestoredPost } from './restored-post';

// 복원에서 blog의 몫: 앱, 앱 코드(blog/apps/<주소>/code/, 버전 1이 된다), 메뉴 · 호 · 페이지(RestoredPlaces), 글, 사진. 글 → wiki 연결은 값이라 wiki가 묶음에 없어도(공개 저장소) 그대로 둔다.
// 글 자리 사본(vault.post_marks)과 앱 공개 여부 사본(vault.app_marks)은 vault의 몫이고, 이벤트를 남기지 않는다: 플러그인과 일꾼이 할 일이 생기지 않는다.
// 앱 파일이 없는데 공개 · 링크 공개 글이 있으면 앱이 생기기 전의 백업이다: 글을 모두 기본 앱(RestoredApp.former)에 넣는다.
export class PostRestore extends ArchivePart {
  private static readonly APP = /^blog\/apps\/[^/]+\.yml$/;
  private static readonly POST = /^blog\/posts\/.+\.md$/;
  private static readonly PHOTO = /^assets\/([0-9a-f]{64})\.([a-z0-9]+)$/;
  private static readonly MENUS = /^blog\/apps\/[^/]+\/menus\.yml$/;
  private static readonly ISSUE = /^blog\/apps\/[^/]+\/issues\/.+\.yml$/;

  private constructor(
    private readonly apps: readonly RestoredApp[],
    private readonly posts: readonly RestoredPost[],
    private readonly photos: ReadonlyMap<string, ArchiveBlob>,
    /** 앱 주소마다 백업 때 보이던 코드 */
    private readonly codes: ReadonlyMap<string, RestoredAppCode>,
    /** 앱이 생기기 전의 백업인가 */
    private readonly former: boolean,
    /** 메뉴 · 호 · 페이지 */
    private readonly places: RestoredPlaces,
  ) {
    super();
  }

  static read(files: readonly ArchiveFile[]): PostRestore {
    const apps: RestoredApp[] = [];
    const posts: RestoredPost[] = [];
    const photos = new Map<string, ArchiveBlob>();
    const code: ArchiveFile[] = [];
    const menus: ArchiveRecord[] = [];
    const issues: ArchiveRecord[] = [];
    const pages: ArchiveRecord[] = [];
    const pageFiles: ArchiveFile[] = [];
    for (const file of files) {
      if (PostRestore.APP.test(file.path)) {
        const text = PostRestore.textOf(file);
        for (const record of ArchiveRecord.listOfYaml(file.path, text))
          apps.push(RestoredApp.read(record));
      } else if (PostRestore.POST.test(file.path)) {
        posts.push(RestoredPost.read(PostRestore.document(file, 'post', ArchiveQuery.FORMAT)));
      } else if (RestoredAppCode.PATH.test(file.path)) {
        code.push(file);
      } else if (PostRestore.MENUS.test(file.path)) {
        menus.push(...ArchiveRecord.listOfYaml(file.path, PostRestore.textOf(file)));
      } else if (PostRestore.ISSUE.test(file.path)) {
        issues.push(...ArchiveRecord.listOfYaml(file.path, PostRestore.textOf(file)));
      } else if (RestoredPage.META.test(file.path)) {
        pages.push(...ArchiveRecord.listOfYaml(file.path, PostRestore.textOf(file)));
      } else if (RestoredPage.FILE.test(file.path)) {
        pageFiles.push(file);
      } else if (file.path.startsWith('assets/')) {
        const [hash, blob] = PostRestore.photo(file);
        photos.set(hash, blob);
      } else if (file.path.startsWith('blog/')) {
        throw new RuleViolation(`모르는 파일이에요: ${file.path}`);
      }
    }
    PostRestore.assertUnique(
      apps.map((a) => a.id),
      '앱 id',
    );
    PostRestore.assertUnique(
      apps.map((a) => a.slug),
      '앱 주소',
    );
    if (apps.filter((a) => a.home).length > 1)
      throw new RuleViolation('첫 화면으로 고정한 앱이 둘 이상이에요');
    PostRestore.assertUnique(
      posts.map((p) => p.id),
      '글 id',
    );
    PostRestore.assertUnique(
      posts.map((p) => p.slug),
      '글 주소',
    );
    const former = apps.length === 0 && posts.some((p) => p.shown);
    if (!former) PostRestore.assertInApps(apps, posts);
    const places = RestoredPlaces.read(menus, issues, pages, pageFiles);
    places.assertFits(apps, posts);
    const codes = RestoredAppCode.read(code);
    const slugs = new Set(apps.map((a) => a.slug));
    for (const slug of codes.keys())
      if (!slugs.has(slug)) throw new RuleViolation(`없는 앱의 코드예요: blog/apps/${slug}/code/`);
    return new PostRestore(apps, posts, photos, codes, former, places);
  }

  /** 글이 가리키는 앱이 들어오는가, 보이는 글이 앱 안에 있는가 (DB의 외래키 · CHECK에 걸리기 전에 어느 글인지 알린다) */
  private static assertInApps(apps: readonly RestoredApp[], posts: readonly RestoredPost[]): void {
    const ids = new Set(apps.map((a) => a.id));
    for (const post of posts) {
      if (post.appId !== null && !ids.has(post.appId))
        throw new RuleViolation(`글 ${post.slug}: 없는 앱을 가리켜요: ${post.appId}`);
      if (post.appId === null && post.shown)
        throw new RuleViolation(`글 ${post.slug}: 앱 밖의 글은 공개할 수 없어요`);
    }
  }

  /** 이름이 곧 내용의 해시인지, 파일의 앞부분이 확장자와 같은 사진인지 본다. SVG 같은 다른 형식은 들어오지 못한다 */
  private static photo(file: ArchiveFile): readonly [string, ArchiveBlob] {
    const [, hash = '', extension] = PostRestore.PHOTO.exec(file.path) ?? [];
    if (!hash) throw new RuleViolation(`모르는 파일이에요: ${file.path}`);
    if (createHash('sha256').update(file.body).digest('hex') !== hash)
      throw new RuleViolation(`${file.path}: 내용이 파일 이름의 해시와 달라요`);
    const mime = ImagePolicy.mimeOf(file.body);
    if (!mime || ImagePolicy.EXTENSIONS[mime] !== extension)
      throw new RuleViolation(`${file.path}: 확장자와 다른 형식의 파일이에요`);
    return [hash, new ArchiveBlob(file.body, mime)];
  }

  get counts(): ReadonlyMap<string, number> {
    return PostRestore.present([
      ['앱', this.apps.length + (this.former ? 1 : 0)],
      ['앱 코드', this.codes.size],
      ['메뉴', this.places.menus.length],
      ['호', this.places.issues.length],
      ['글', this.posts.length],
      ['페이지', this.places.pages.length],
      ['사진', this.photos.size],
    ]);
  }

  override get blobs(): readonly ArchiveBlob[] {
    return [
      ...this.photos.values(),
      ...[...this.codes.values()].flatMap((c) => c.blobs),
      ...this.places.blobs,
    ];
  }

  override get notes(): readonly string[] {
    const attached = new Set(this.posts.flatMap((p) => p.photos));
    const icons = new Set(this.apps.flatMap((a) => (a.icon === null ? [] : [a.icon])));
    const lost = [...attached, ...icons].filter((hash) => !this.photos.has(hash)).length;
    const loose = [...this.photos.keys()].filter((h) => !attached.has(h) && !icons.has(h)).length;
    // 페이지가 없는 묶음(2026-11-28 전의 백업)의 페이지 앱
    const pageApps = this.places.pages.length > 0 ? 0 : this.apps.filter((a) => a.isPage).length;
    return [
      ...(lost > 0 ? [`글 · 앱이 쓰는데 묶음에 없는 사진 ${lost}개는 빠져요`] : []),
      ...(loose > 0 ? [`어느 글에도 붙지 않은 사진 ${loose}개는 다음 내보내기에서 빠져요`] : []),
      ...(pageApps > 0
        ? [`이 묶음에는 페이지가 없어 페이지 앱 ${pageApps}개는 페이지 없이 들어와요`]
        : []),
    ];
  }

  /** 있는 앱과 글의 수 (휴지통 포함: 주소를 차지한다). 끝날 때까지 새 앱 · 글이 끼어들지 못하게 잠근다 */
  async existing(tx: Sql): Promise<ReadonlyMap<string, number>> {
    const [apps, posts, pages] = await new PostRestoreRepository(tx).existing();
    return PostRestore.present([
      ['앱', apps],
      ['글', posts],
      ['페이지', pages],
    ]);
  }

  async write(tx: Sql, spaceId: string): Promise<readonly string[]> {
    const repository = new PostRestoreRepository(tx);
    const apps = this.former ? [RestoredApp.former(spaceId)] : this.apps;
    for (const app of apps) {
      const withIcon = app.icon !== null && this.photos.has(app.icon);
      await repository.saveApp(spaceId, app, withIcon, this.codes.get(app.slug) ?? null);
    }
    await this.places.writeMenus(repository, spaceId);
    for (const post of this.posts) {
      const photos = post.photos.filter((hash) => this.photos.has(hash));
      await repository.save(spaceId, post, photos, this.former ? spaceId : post.appId);
    }
    await this.places.writePages(repository, spaceId);
    return this.former
      ? [`앱이 생기기 전의 백업이라 글 ${this.posts.length}개를 블로그 앱(/blog)에 넣었어요`]
      : [];
  }
}
