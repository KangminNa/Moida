import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, Lookups, NotFound } from '../../platform';
import { AdminRowHistoryInput, type DataListInput, FeedInput } from './app-data.input';
import { AppFeedView, AppRowHistoryView, AppRowsView } from './app-data.view';
import { AppTableRepository } from './app-table.repository';

// 앱 표 줄의 기록 · RSS 읽기 (Moida 2 S5a, 블로그 → 앱): 글의 판(history)과 앱의 RSS(feed)를 앱 표가 대신한다.
// 기록은 관리자만, RSS는 누구나 (보이는 앱 = 방문자에게는 공개 앱, Lookups app). 둘 다 서버 역할로 읽는다:
// RSS는 공개한 줄만 고르고, 기록은 관리자의 줄 읽기처럼 모든 줄의 것이다
@Injectable()
export class AppRowQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly lookups: Lookups,
  ) {
    super(db);
  }

  async history(actor: Actor, req: AdminRowHistoryInput): Promise<AppRowHistoryView> {
    actor.assertOwner();
    await this.lookups.assertVisible('app', actor, [req.row.appId], '없는 앱이에요');
    return this.db.transaction(async (tx) => {
      const tables = new AppTableRepository(tx);
      const table = await tables.openOf(req.row.appId, req.row.table);
      if (!table) throw new NotFound('없는 표예요');
      return new AppRowHistoryView(
        await tables.historyOf(table, req.row.id, AdminRowHistoryInput.LIMIT),
      );
    });
  }

  /**
   * 방문자의 줄 읽기 (Moida 2 S5b, 블로그 → 앱): 기본 도메인의 앱 화면(/<앱>)은 격리돼 회원 API를 쓰지 못한다. 그래서
   * 누구나 읽는 표(read anyone)만 로그인 없이 읽는다. 회원 쪽 역할로 읽어 공개하는 표는 공개한 줄만 (행 수준 보안이 거른다)
   */
  async publicList(actor: Actor, appId: string, req: DataListInput): Promise<AppRowsView> {
    await this.lookups.assertVisible('app', actor, [appId], '없는 앱이에요');
    return this.db.transaction(async (tx) => {
      const tables = new AppTableRepository(tx);
      const table = await tables.openOf(appId, req.table);
      if (!table?.memberReadable || table.readRule !== 'anyone') throw new NotFound('없는 표예요');
      table.assertSortable(req.order[0]);
      const filters = [...req.filters]
        .filter(([column]) => column !== 'owner')
        .map(([column, expression]) => table.filterOf(column, expression));
      await tables.asMember(null);
      const rows = await tables.readRows(table, filters, req.order, req.limit, req.offset);
      return new AppRowsView(rows.slice(0, req.limit), rows.length > req.limit, null);
    });
  }

  /** 앱의 RSS: feed를 선언한 열린 표의 공개한 줄 (선언이 없으면 빈 목록) */
  async feed(actor: Actor, req: FeedInput): Promise<AppFeedView> {
    await this.lookups.assertVisible('app', actor, [req.appId], '없는 앱이에요');
    return this.db.transaction(async (tx) => {
      const tables = new AppTableRepository(tx);
      const table = (await tables.listOf(req.appId)).find((t) => t.isOpen && t.feed !== null);
      if (!table?.feed) return new AppFeedView(null, null, []);
      return new AppFeedView(
        table.name,
        table.feed.path,
        await tables.feedRows(table, FeedInput.LIMIT),
      );
    });
  }
}
