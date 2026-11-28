import { type ArchiveRecord, BaseEntity } from '../../platform';
import type { MenuNew, MenuRow } from '../blog.tables';
import { Menu } from './menu';

/**
 * blog/apps/<앱 주소>/menus.yml의 메뉴 하나 (2026-11-28, docs/보관형식.md). id · 종류 · 앱을 지키고,
 * 칸은 관리자가 만들 때와 같은 규칙(Menu.open)으로 본다. 편집 방침은 앱처럼 싣지 않아 빈 채로 들어온다
 */
export class RestoredMenu extends BaseEntity {
  private static readonly KNOWN: ReadonlySet<string> = new Set([
    'moida_id',
    'moida_app',
    'kind',
    'name',
    'slug',
    'sort',
    'rss',
  ]);

  private constructor(
    /** 메뉴 행. 공간은 넣을 때 정해진다 */
    private readonly fields: Omit<MenuNew, 'space_id'>,
  ) {
    super(fields.id, 1);
  }

  static read(record: ArchiveRecord): RestoredMenu {
    const unknown = Object.keys(record.unknownKeys(RestoredMenu.KNOWN));
    if (unknown.length > 0)
      throw record.problem(`메뉴 파일에는 모르는 키를 둘 수 없어요: ${unknown.join(', ')}`);
    const appId = record.id('moida_app');
    const at = record.createdAt;
    const checked = record.attempt(
      () =>
        Menu.open(
          '',
          appId,
          record.text('kind'),
          {
            name: record.text('name'),
            slug: record.text('slug'),
            sort: record.number('sort'),
            rss: record.flag('rss', true),
          },
          at,
        ).unsaved,
    ) as MenuRow;
    return new RestoredMenu({
      ...checked,
      id: record.id(),
      app_id: appId,
      created_at: at,
      updated_at: at,
    });
  }

  get appId(): string {
    return this.fields.app_id;
  }

  get slug(): string {
    return this.fields.slug;
  }

  get kind(): string {
    return this.fields.kind ?? Menu.POSTS;
  }

  /** 호 · 글 · 페이지가 이 메뉴에 들 수 있는지 (관리자가 담을 때와 같은 판단) */
  assertHolds(thing: 'post' | 'page' | 'issue'): void {
    Menu.restore(this.rowIn('')).assertHolds(thing);
  }

  rowIn(spaceId: string): MenuRow {
    return { ...this.fields, space_id: spaceId } as MenuRow;
  }
}
