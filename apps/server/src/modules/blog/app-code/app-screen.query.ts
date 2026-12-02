import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { App } from '../app/app';
import { apps } from '../blog.schema';
import type { AppRow, PageRow } from '../blog.tables';
import { AppScreenDataView } from './app-screen.view';

// 앱 화면 하나의 데이터 (스토어 1-6, 데이터 약속 moida: 2). 앱은 AppSiteQuery가 이미 정했다: 방문자에게는 공개 앱,
// 미리 보기 토큰에는 그 앱 하나(비공개여도 공개된 것처럼). 그래서 여기서는 앱 공개 여부를 다시 보지 않고 그 앱 안의
// 방문자에게 보이는 것만 읽는다: 공개 페이지. 글 · 메뉴 · 호는 2026-12-02(Moida 2 S5c)에 없앴다: 글은 앱 표의 줄이다
@Injectable()
export class AppScreenQuery extends BaseQuery {
  static readonly HOME = 'home';
  /** 커뮤니티 글 하나 (t/<글>, 스토어 3-2). 글은 community에 있어 웹이 회원 API로 채운다 */
  static readonly TOPIC = 'topic';
  /** 앱 안의 다른 화면 (/<앱>/<이름> → <이름>.html, 페이지 앱 P1 2026-11-20) */
  static readonly VIEW = 'view';
  private static readonly VIEW_NAME = /^(?!index$|404$)[a-z0-9][a-z0-9-]{0,59}$/;
  static readonly MISSING = 'missing';
  private static readonly ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  /**
   * 앱 안 경로의 화면: '' 첫 화면, t/<글>, <이름>(앱 안의 다른 화면). 그 밖은 missing.
   * base: 이 화면의 앱 주소 앞부분, site: 앱 도메인으로 연 화면이면 기본 도메인의 출처 (AppScreenDataView)
   */
  async screen(
    _actor: Actor,
    app: Readonly<AppRow>,
    base: string,
    site: string | null,
    path: readonly string[],
  ): Promise<AppScreenDataView> {
    const [first, second, ...rest] = path;
    if (first === undefined)
      return (await this.frame(AppScreenQuery.HOME, app, base, site)).withPages(
        await this.pagesOf(app.id),
      );
    if (rest.length > 0) return this.frame(AppScreenQuery.MISSING, app, base, site);
    // 커뮤니티 글 하나 t/<글> (스토어 3-2): 글 · 댓글은 community에 있어 앱 JS가 moida.js로 채운다
    if (first === 't' && second !== undefined)
      return AppScreenQuery.ID.test(second)
        ? this.frame(AppScreenQuery.TOPIC, app, base, site)
        : this.frame(AppScreenQuery.MISSING, app, base, site);
    // 한 칸짜리 다른 주소: 앱 안의 화면 이름 (앱 JS가 그린다, 데이터는 화면 이름만)
    if (second === undefined && AppScreenQuery.VIEW_NAME.test(first))
      return (await this.frame(AppScreenQuery.VIEW, app, base, site)).withView(first);
    return this.frame(AppScreenQuery.MISSING, app, base, site);
  }

  /** 모든 화면에 드는 것: 공개 앱 목록 · 그래프 링크 */
  private async frame(
    screen: string,
    app: Readonly<AppRow>,
    base: string,
    site: string | null,
  ): Promise<AppScreenDataView> {
    const shown = await this.rows(
      apps,
      { space_id: app.space_id, visibility: App.PUBLIC },
      { order: ['sort', 'created_at', 'id'] },
    );
    // 그래프는 공개 앱이 있으면 링크를 보인다 (그래프가 무엇을 보일지는 vault가 정한다)
    return new AppScreenDataView(screen, app, base, shown, shown.length > 0, site);
  }

  /** 앱의 공개 페이지, 고친 순서 */
  private pagesOf(appId: string): Promise<Pick<PageRow, 'name' | 'title' | 'updated_at'>[]> {
    return this.sql<Pick<PageRow, 'name' | 'title' | 'updated_at'>[]>`
      SELECT name, title, updated_at FROM blog.pages
      WHERE app_id = ${appId} AND visibility = 'public'
      ORDER BY updated_at DESC, id DESC`;
  }
}
