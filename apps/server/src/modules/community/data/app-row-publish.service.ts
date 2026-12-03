import { Injectable } from '@nestjs/common';
import {
  type Actor,
  ApprovedActor,
  BaseService,
  DomainEvent,
  Forbidden,
  NotFound,
  Outbox,
  type Sql,
} from '../../platform';
import type { AdminRowStatusInput } from './app-data.input';
import { AppTable } from './app-table';
import { AppTableRepository } from './app-table.repository';

/** 처음 공개한 줄 (Moida 2 S5c, 예전 blog.post.published): 메일 플러그인의 새 글 소식이 받는다 */
const PUBLISHED = 'community.app_row.published';

// 공개하는 앱 표의 줄 공개 (2026-12-01, 블로그도 앱 중 하나). 줄은 임시로 들어오고, 방문자 · 회원에게 보이게 하는 길은 둘뿐이다:
// 관리자의 [공개] · [내리기](setStatus)와 대화의 결과 카드에서 승인한 공개(publishApproved, 동작 app.row.publish, 원칙 7).
// 공개 범위는 서버 역할로 바꾼다 (회원 쪽 정책은 임시까지만 쓴다)
@Injectable()
export class AppRowPublishService extends BaseService {
  private static readonly MISSING = '없는 줄이에요';

  /** 관리자가 줄 하나를 공개하거나 내린다 */
  async setStatus(actor: Actor, req: AdminRowStatusInput): Promise<void> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const now = new Date();
    await this.transaction(async (tx) => {
      const tables = new AppTableRepository(tx);
      const table = await tables.openOf(req.row.appId, req.row.table);
      if (!table?.inSpace(spaceId)) throw new NotFound('없는 표예요');
      const status = table.statusOf(req.status);
      const first =
        status === AppTable.PUBLISHED && (await tables.publishedAt(table, req.row.id)) === null;
      if ((await tables.setStatus(table, req.row.id, status, now)) === 0)
        throw new NotFound(AppRowPublishService.MISSING);
      if (first) await AppRowPublishService.announce(tx, spaceId, tables, table, req.row.id);
    });
  }

  /**
   * 승인한 공개: 그 공간의 열린 공개하는 표에서 줄을 찾아 공개한다. 두 번 받아도 같다. 그사이 줄이 지워졌거나 표가 닫혔거나
   * 승인한 버전 뒤에 줄이 고쳐졌으면(revision이 다름) 아무것도 바꾸지 않는다: 고친 줄은 서버가 새 버전으로 다시 묻는다
   * (작업에 묶이지 않은 결재라 결과를 task에 돌려주지 않는다)
   */
  async publishApproved(actor: Actor, rowId: string, version: number): Promise<boolean> {
    if (!(actor instanceof ApprovedActor) || actor.action !== AppTable.PUBLISH_ACTION)
      throw new Forbidden('publish');
    const spaceId = actor.requireSpace();
    const now = new Date();
    return this.transaction(async (tx) => {
      const tables = new AppTableRepository(tx);
      for (const table of await tables.publishingOf(spaceId)) {
        const revision = await tables.revisionOf(table, rowId);
        if (revision === null) continue;
        if (revision !== version) return false;
        const first = (await tables.publishedAt(table, rowId)) === null;
        await tables.setStatus(table, rowId, AppTable.PUBLISHED, now);
        if (first) await AppRowPublishService.announce(tx, spaceId, tables, table, rowId);
        return true;
      }
      return false;
    });
  }

  /** 처음 공개했다: 제목 · 요약(RSS 칸, 없으면 title 칸) · 앱 안 주소와 함께 알린다 */
  private static async announce(
    tx: Sql,
    spaceId: string,
    tables: AppTableRepository,
    table: AppTable,
    rowId: string,
  ): Promise<void> {
    const row = await tables.readRow(table, rowId);
    const text = (column: string | null | undefined) =>
      column ? String(row?.[column] ?? '').slice(0, 300) : '';
    await new Outbox(tx).publish([
      new DomainEvent(PUBLISHED, 1, spaceId, {
        appId: table.appId,
        table: table.name,
        rowId,
        title: text(table.titleColumn),
        summary: text(table.feed?.summary),
        path: table.pathOf(rowId),
      }),
    ]);
  }
}
