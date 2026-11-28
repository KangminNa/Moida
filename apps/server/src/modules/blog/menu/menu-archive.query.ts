import { Injectable } from '@nestjs/common';
import { type Actor, ArchiveFile, BaseQuery, Database } from '../../platform';
import { App } from '../app/app';
import type { AppRow, IssueRow, MenuRow } from '../blog.tables';
import { Issue } from '../issue/issue';

/** 보관 파일로 쓰는 호 한 줄: 호의 칸과 든 메뉴의 주소 */
interface ArchivedIssue extends IssueRow {
  menu_slug: string;
  app_id: string;
}

// 메뉴 · 매거진 호의 보관 파일 (2026-11-28, docs/보관형식.md): 앱마다 blog/apps/<앱 주소>/menus.yml(메뉴 목록, 순서대로)과
// 호마다 blog/apps/<앱 주소>/issues/<메뉴 주소>/<번호>.yml. 호에 든 글은 글의 앞부분(moida_issue)이 가리킨다.
// 메뉴의 편집 방침은 앱의 방침처럼 싣지 않는다 (공개 저장소로 갈 수 있다). 공개 저장소로는 공개 앱의 메뉴와 발행한 호만 나간다
@Injectable()
export class MenuArchiveQuery extends BaseQuery {
  constructor(db: Database) {
    super(db);
  }

  async files(actor: Actor, apps: readonly AppRow[]): Promise<ArchiveFile[]> {
    const where = actor.spaceId === null ? this.sql`TRUE` : this.sql`space_id = ${actor.spaceId}`;
    const menus = await this.sql<MenuRow[]>`
      SELECT * FROM blog.menus WHERE ${where} ORDER BY sort, created_at, id`;
    const issues = await this.sql<ArchivedIssue[]>`
      SELECT i.*, m.slug AS menu_slug, m.app_id FROM blog.issues i JOIN blog.menus m ON m.id = i.menu_id
      WHERE ${actor.spaceId === null ? this.sql`TRUE` : this.sql`i.space_id = ${actor.spaceId}`}
      ORDER BY m.slug, i.number`;
    const files: ArchiveFile[] = [];
    for (const app of apps) {
      const open = app.visibility === App.PUBLIC;
      const own = menus.filter((m) => m.app_id === app.id);
      if (own.length > 0) {
        const file = ArchiveFile.yamlList(
          `blog/apps/${app.slug}/menus.yml`,
          own.map((m) => ({
            moida_id: m.id,
            moida_app: m.app_id,
            kind: m.kind,
            name: m.name,
            slug: m.slug,
            sort: m.sort,
            rss: m.rss,
          })),
        );
        files.push(open ? file : file.keptPrivate());
      }
      for (const i of issues.filter((x) => x.app_id === app.id)) {
        const file = ArchiveFile.yamlList(
          `blog/apps/${app.slug}/issues/${i.menu_slug}/${i.number}.yml`,
          [
            {
              moida_id: i.id,
              moida_menu: i.menu_id,
              number: i.number,
              title: i.title,
              intro: i.intro,
              status: i.status,
              published: i.published_at,
            },
          ],
        );
        files.push(open && i.status === Issue.PUBLISHED ? file : file.keptPrivate());
      }
    }
    return files;
  }
}
