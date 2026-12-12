import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import { WebFind } from './web-find';
import { type WebFindLine, WebFindListView, WebFindView } from './web-find.view';

// 찾기 읽기 (관리자만, 2026-12-12). 그 찾기의 일(요청 id 'web-find:<찾기>')의 상태와 마지막 실행 기록 한 줄을 함께
@Injectable()
export class WebFindQuery extends BaseQuery {
  private static readonly RECENT = 20;
  private static readonly STEP_MAX = 140;

  async one(actor: Actor, id: string): Promise<WebFindView> {
    actor.assertOwner();
    const [row] = await this.lines(actor.requireSpace(), id, 1);
    if (!row) throw new NotFound('찾기를 찾을 수 없어요');
    return new WebFindView(row);
  }

  async recent(actor: Actor): Promise<WebFindListView> {
    actor.assertOwner();
    return new WebFindListView(await this.lines(actor.requireSpace(), null, WebFindQuery.RECENT));
  }

  private lines(spaceId: string, id: string | null, limit: number): Promise<WebFindLine[]> {
    return this.sql<WebFindLine[]>`
      SELECT f.*, t.id AS task_id, t.status AS task_status,
        (SELECT left(e.body, ${WebFindQuery.STEP_MAX}) FROM task.task_events e
          WHERE e.task_id = t.id AND e.kind IN ('read', 'write') ORDER BY e.id DESC LIMIT 1) AS step
      FROM task.web_finds f
      LEFT JOIN task.tasks t
        ON t.space_id = f.space_id AND t.request_id = ${WebFind.REQUEST_PREFIX} || f.id::text
      WHERE f.space_id = ${spaceId} ${id === null ? this.sql`` : this.sql`AND f.id = ${id}`}
      ORDER BY f.id DESC LIMIT ${limit}`;
  }
}
