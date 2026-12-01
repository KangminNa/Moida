import { Injectable } from '@nestjs/common';
import { type Actor, ApprovedActor, BaseService, Forbidden, NotFound } from '../../platform';
import type { AdminRowStatusInput } from './app-data.input';
import { AppTable } from './app-table';
import { AppTableRepository } from './app-table.repository';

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
      if ((await tables.setStatus(table, req.row.id, status, now)) === 0)
        throw new NotFound(AppRowPublishService.MISSING);
    });
  }

  /**
   * 승인한 공개: 그 공간의 열린 공개하는 표에서 줄을 찾아 공개한다. 두 번 받아도 같다. 그사이 줄이 지워졌거나 표가 닫혔으면
   * 아무것도 바꾸지 않는다 (작업에 묶이지 않은 결재라 결과를 task에 돌려주지 않는다)
   */
  async publishApproved(actor: Actor, rowId: string): Promise<boolean> {
    if (!(actor instanceof ApprovedActor) || actor.action !== AppTable.PUBLISH_ACTION)
      throw new Forbidden('publish');
    const spaceId = actor.requireSpace();
    const now = new Date();
    return this.transaction(async (tx) => {
      const tables = new AppTableRepository(tx);
      for (const table of await tables.publishingOf(spaceId))
        if (await tables.hasRow(table, rowId)) {
          await tables.setStatus(table, rowId, AppTable.PUBLISHED, now);
          return true;
        }
      return false;
    });
  }
}
