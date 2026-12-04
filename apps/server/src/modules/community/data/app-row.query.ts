import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, Lookups, NotFound, VisitorActor } from '../../platform';
import { appTables } from '../community.schema';
import { AdminRowHistoryInput, type DataListInput, FeedInput } from './app-data.input';
import { AppFeedView, AppRowFoundView, AppRowHistoryView, AppRowsView } from './app-data.view';
import { AppTable } from './app-table';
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
   * 관리자: 공개하는 표의 줄 하나를 id로 (Moida 2 S5c, 승인 화면이 공개할 글을 보인다): 공간의 열린 공개하는 표에서 찾는다. 없으면 404
   */
  async adminRow(actor: Actor, rowId: string): Promise<AppRowFoundView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.db.transaction(async (tx) => {
      const tables = new AppTableRepository(tx);
      for (const table of await tables.publishingOf(spaceId)) {
        const row = await tables.readRow(table, rowId);
        if (row) return new AppRowFoundView(table.appId, table.name, row);
      }
      throw new NotFound('공개하는 표에 없는 줄이에요');
    });
  }

  /**
   * 방문자의 줄 읽기 (Moida 2 S5b, 블로그 → 앱): 기본 도메인의 앱 화면(/<앱>)은 격리돼 회원 API를 쓰지 못한다. 그래서
   * 누구나 읽는 표(read anyone)만 로그인 없이 읽는다. 회원 쪽 역할로 읽어 공개하는 표는 공개한 줄만 (행 수준 보안이 거른다)
   */
  async publicList(actor: Actor, appId: string, req: DataListInput): Promise<AppRowsView> {
    await this.lookups.assertVisible('app', actor, [appId], '없는 앱이에요');
    return this.visitorRows(appId, req);
  }

  /**
   * 미리 보기 주소의 줄 읽기 (S5 남은 일, /<앱>/~<토큰>/_/rows): 토큰의 앱 하나를 공개된 것처럼 읽는다 (platform Lookups 'app-ticket').
   * 방문자와 같은 눈이다: 공개하는 표는 공개한 줄만 (토큰 주소는 쿠키 없이 열리고 나눌 수 있어 임시 줄을 싣지 않는다)
   */
  async previewList(actor: Actor, ticket: string, req: DataListInput): Promise<AppRowsView> {
    const appId = (await this.lookups.visible('app-ticket', actor, [ticket])).get(ticket);
    if (!appId) throw new NotFound('없는 앱이에요');
    return this.visitorRows(appId, req);
  }

  /** 누구나 읽는 표(read anyone)만, 회원 쪽 역할로 (공개하는 표는 공개한 줄만, 행 수준 보안이 거른다) */
  private visitorRows(appId: string, req: DataListInput): Promise<AppRowsView> {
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

  /**
   * 공개한 줄 (Moida 2 S5c, platform Lookups 'row-public', 방문자의 눈, 예전 post-public): 공개 앱의 공개하는 표에서 공개한 줄만
   * 줄 id → 앱 안 주소. 메일 플러그인이 소식에 이은 글이 모두 공개됐는지 보고 링크를 붙인다
   */
  async publicPaths(_actor: Actor, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const rows = await this.rows(appTables, { open: true, publish: true });
    const apps = await this.lookups.visible('app', new VisitorActor(), [
      ...new Set(rows.map((r) => r.app_id)),
    ]);
    return this.db.transaction(async (tx) => {
      const tables = new AppTableRepository(tx);
      const out = new Map<string, string>();
      for (const row of rows) {
        if (!apps.has(row.app_id)) continue;
        const table = AppTable.restore(row);
        for (const id of await tables.publishedIds(table, ids)) out.set(id, table.pathOf(id));
      }
      return out;
    });
  }

  /**
   * 작업들이 만든 아직 공개하지 않은 줄 (S5c, Lookups 'task-rows', 예전 task-drafts): 대화의 결과 카드가 그 대화의 일이 만든
   * 임시 글의 공개 승인을 올리고, 다시 맡긴 회차가 새 줄 대신 그 줄을 고친다. 서버(system) · 관리자만
   */
  async taskDrafts(actor: Actor, taskIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    if (!actor.canManage()) return new Map();
    const drafts = await this.db.transaction((tx) =>
      new AppTableRepository(tx).draftsByTasks(taskIds),
    );
    return new Map([...drafts].map(([id, draft]) => [id, draft.label]));
  }

  /**
   * 그 임시 줄들의 버전 (Lookups 'task-row-revisions', 값은 숫자 글자): 서버가 올리는 공개 승인의 대상 버전.
   * 고친 줄은 버전이 올라 다시 묻는다 (docs/운영.md 8.1). 서버(system) · 관리자만
   */
  async taskDraftRevisions(
    actor: Actor,
    taskIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (!actor.canManage()) return new Map();
    const drafts = await this.db.transaction((tx) =>
      new AppTableRepository(tx).draftsByTasks(taskIds),
    );
    return new Map([...drafts].map(([id, draft]) => [id, String(draft.revision)]));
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
