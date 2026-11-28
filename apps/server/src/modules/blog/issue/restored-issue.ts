import { type ArchiveRecord, BaseEntity } from '../../platform';
import { ISSUE_STATUS, type IssueNew, type IssueRow } from '../blog.tables';
import { Menu } from '../menu/menu';
import type { RestoredMenu } from '../menu/restored-menu';
import { Issue } from './issue';

/**
 * blog/apps/<앱 주소>/issues/<메뉴 주소>/<번호>.yml의 매거진 호 하나 (2026-11-28, docs/보관형식.md).
 * 제목 · 소개는 관리자가 만들 때와 같은 규칙(Issue.open)으로 보고, 발행 상태와 발행한 때는 그대로 둔다.
 * 호에 든 글은 글 쪽(moida_issue · moida_issue_order)이 가리킨다
 */
export class RestoredIssue extends BaseEntity {
  private static readonly KNOWN: ReadonlySet<string> = new Set([
    'moida_id',
    'moida_menu',
    'number',
    'title',
    'intro',
    'status',
    'published',
  ]);

  private constructor(private readonly fields: Omit<IssueNew, 'space_id'>) {
    super(fields.id, 1);
  }

  /** menus: 이 묶음의 메뉴 (호의 메뉴가 들어오는지, 호를 담는 메뉴인지 본다) */
  static read(record: ArchiveRecord, menus: ReadonlyMap<string, RestoredMenu>): RestoredIssue {
    const unknown = Object.keys(record.unknownKeys(RestoredIssue.KNOWN));
    if (unknown.length > 0)
      throw record.problem(`호 파일에는 모르는 키를 둘 수 없어요: ${unknown.join(', ')}`);
    const menuId = record.id('moida_menu');
    const menu = menus.get(menuId);
    if (!menu) throw record.problem(`없는 메뉴의 호예요: ${menuId}`);
    const number = record.number('number');
    if (!Number.isInteger(number) || number < 1) throw record.problem('호 번호는 1부터예요');
    const status = record.oneOf('status', ISSUE_STATUS);
    const publishedAt = record.date('published');
    if ((status === Issue.PUBLISHED) !== (publishedAt !== null))
      throw record.problem('발행한 호에만 발행한 때가 있어요');
    const at = record.createdAt;
    const checked = record.attempt(
      () =>
        Issue.open(
          Menu.restore(menu.rowIn('')),
          number,
          record.text('title'),
          record.optionalText('intro'),
          at,
        ).unsaved,
    ) as IssueRow;
    return new RestoredIssue({
      ...checked,
      id: record.id(),
      menu_id: menuId,
      status,
      published_at: publishedAt,
      created_at: at,
      updated_at: publishedAt ?? at,
    });
  }

  get menuId(): string {
    return this.fields.menu_id;
  }

  /** 메뉴 안의 호 번호 (겹치면 안 된다) */
  get key(): string {
    return `${this.fields.menu_id}:${this.fields.number}`;
  }

  rowIn(spaceId: string): IssueRow {
    return { ...this.fields, space_id: spaceId } as IssueRow;
  }
}
