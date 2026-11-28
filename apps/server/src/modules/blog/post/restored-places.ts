import {
  type ArchiveBlob,
  type ArchiveFile,
  type ArchiveRecord,
  RuleViolation,
} from '../../platform';
import type { RestoredApp } from '../app/restored-app';
import { RestoredIssue } from '../issue/restored-issue';
import { RestoredMenu } from '../menu/restored-menu';
import { RestoredPage } from '../page/restored-page';
import type { PostRestoreRepository } from './post-restore.repository';
import type { RestoredPost } from './restored-post';

// 복원의 메뉴 · 매거진 호 · 페이지 (2026-11-28 백업 누락을 막음, docs/보관형식.md). 글보다 먼저 메뉴 · 호를 넣고(글이 가리킨다),
// 페이지는 글 뒤에 넣는다. 가리키는 것이 묶음에 없거나 담을 수 없는 메뉴면 DB의 외래키 · CHECK보다 먼저 어느 것인지 알린다.
// 이 파일이 없는 옛 백업은 메뉴 · 호 · 페이지 없이 그대로 들어온다
export class RestoredPlaces {
  private constructor(
    readonly menus: readonly RestoredMenu[],
    readonly issues: readonly RestoredIssue[],
    readonly pages: readonly RestoredPage[],
  ) {}

  /** 메뉴 · 호 · 페이지 앞부분의 항목(PostRestore가 글자로 읽어 넘긴다)과 blog/pages/<이름>/<파일> */
  static read(
    menuRecords: readonly ArchiveRecord[],
    issueRecords: readonly ArchiveRecord[],
    pageRecords: readonly ArchiveRecord[],
    pageFiles: readonly ArchiveFile[],
  ): RestoredPlaces {
    const menus = menuRecords.map((r) => RestoredMenu.read(r));
    const byId = new Map(menus.map((m) => [m.id, m]));
    const issues = issueRecords.map((r) => RestoredIssue.read(r, byId));
    const groups = new Map<string, ArchiveFile[]>();
    for (const file of pageFiles) {
      const name = RestoredPage.FILE.exec(file.path)?.[1] ?? '';
      groups.set(name, [...(groups.get(name) ?? []), file]);
    }
    const pages = pageRecords.map((r) => RestoredPage.read(r, groups.get(r.text('name')) ?? []));
    const named = new Set(pages.map((p) => p.name));
    for (const name of groups.keys())
      if (!named.has(name))
        throw new RuleViolation(`없는 페이지의 파일이에요: blog/pages/${name}/`);
    return new RestoredPlaces(menus, issues, pages);
  }

  /** 메뉴 · 호 · 페이지가 들어오는 앱 · 메뉴를 가리키는지, 글이 담길 수 있는 곳을 가리키는지 */
  assertFits(apps: readonly RestoredApp[], posts: readonly RestoredPost[]): void {
    RestoredPlaces.unique(
      this.menus.map((m) => m.id),
      '메뉴 id',
    );
    RestoredPlaces.unique(
      this.menus.map((m) => `${m.appId}/${m.slug}`),
      '앱 안의 메뉴 주소',
    );
    RestoredPlaces.unique(
      this.issues.map((i) => i.id),
      '호 id',
    );
    RestoredPlaces.unique(
      this.issues.map((i) => i.key),
      '메뉴 안의 호 번호',
    );
    RestoredPlaces.unique(
      this.pages.map((p) => p.id),
      '페이지 id',
    );
    RestoredPlaces.unique(
      this.pages.map((p) => p.name),
      '페이지 이름',
    );
    const appIds = new Set(apps.map((a) => a.id));
    const menus = new Map(this.menus.map((m) => [m.id, m]));
    const issues = new Map(this.issues.map((i) => [i.id, i]));
    for (const menu of this.menus)
      if (!appIds.has(menu.appId)) throw new RuleViolation(`메뉴 ${menu.slug}: 없는 앱이에요`);
    for (const post of posts) {
      const menu = post.menuId === null ? null : menus.get(post.menuId);
      const issue = post.issueId === null ? null : issues.get(post.issueId);
      if (menu === undefined || issue === undefined)
        throw new RuleViolation(`글 ${post.slug}: 없는 메뉴 · 호를 가리켜요`);
      const place = menu ?? (issue ? menus.get(issue.menuId) : null);
      if (menu) RestoredPlaces.holds(menu, 'post', `글 ${post.slug}`);
      if (place && place.appId !== post.appId)
        throw new RuleViolation(`글 ${post.slug}: 다른 앱의 메뉴 · 호예요`);
    }
    for (const page of this.pages) {
      if (page.appId !== null && !appIds.has(page.appId))
        throw new RuleViolation(`페이지 ${page.name}: 없는 앱이에요`);
      if (page.menuId === null) continue;
      const menu = menus.get(page.menuId);
      if (!menu || menu.appId !== page.appId)
        throw new RuleViolation(`페이지 ${page.name}: 없거나 다른 앱의 메뉴예요`);
      RestoredPlaces.holds(menu, 'page', `페이지 ${page.name}`);
    }
  }

  get blobs(): readonly ArchiveBlob[] {
    return this.pages.flatMap((p) => p.blobs);
  }

  /** 글보다 먼저: 메뉴와 호 */
  async writeMenus(repository: PostRestoreRepository, spaceId: string): Promise<void> {
    for (const menu of this.menus) await repository.saveMenu(menu.rowIn(spaceId));
    for (const issue of this.issues) await repository.saveIssue(issue.rowIn(spaceId));
  }

  /** 글 뒤에: 페이지와 판 1 */
  async writePages(repository: PostRestoreRepository, spaceId: string): Promise<void> {
    for (const page of this.pages) await repository.savePage(page.rowIn(spaceId), page.revision());
  }

  private static holds(menu: RestoredMenu, thing: 'post' | 'page', who: string): void {
    try {
      menu.assertHolds(thing);
    } catch (error) {
      if (error instanceof RuleViolation) throw new RuleViolation(`${who}: ${error.message}`);
      throw error;
    }
  }

  private static unique(values: readonly string[], what: string): void {
    const seen = new Set<string>();
    for (const value of values) {
      if (seen.has(value)) throw new RuleViolation(`${what}이(가) 겹쳐요: ${value}`);
      seen.add(value);
    }
  }
}
