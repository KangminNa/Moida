import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import { WebFind } from './web-find';
import {
  type WebFindEarlier,
  type WebFindLine,
  WebFindListView,
  WebFindView,
} from './web-find.view';

// 찾기 읽기 (관리자만, 2026-12-12). 그 찾기의 일(요청 id 'web-find:<찾기>')의 상태와 마지막 실행 기록 한 줄을 함께
@Injectable()
export class WebFindQuery extends BaseQuery {
  private static readonly RECENT = 20;
  private static readonly STEP_MAX = 140;

  async one(actor: Actor, id: string): Promise<WebFindView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const [row] = await this.lines(spaceId, id, 1);
    if (!row) throw new NotFound('찾기를 찾을 수 없어요');
    return new WebFindView(row, await this.earlier(spaceId, id));
  }

  /** 흐름마다 마지막 찾기만 (이어 물은 앞 찾기는 그 흐름 안에서 접혀 보인다) */
  async recent(actor: Actor): Promise<WebFindListView> {
    actor.assertOwner();
    return new WebFindListView(await this.lines(actor.requireSpace(), null, WebFindQuery.RECENT));
  }

  /** 그 찾기 앞의 차례들 (첫 찾기부터). 화면은 한 줄로 접는다 */
  private earlier(spaceId: string, id: string): Promise<WebFindEarlier[]> {
    return this.sql<WebFindEarlier[]>`
      WITH RECURSIVE up AS (
        SELECT f.follows_id AS id, 1 AS depth FROM task.web_finds f
          WHERE f.space_id = ${spaceId} AND f.id = ${id} AND f.follows_id IS NOT NULL
        UNION ALL
        SELECT p.follows_id, up.depth + 1 FROM task.web_finds p JOIN up ON p.id = up.id
          WHERE p.follows_id IS NOT NULL
      )
      SELECT f.id, f.q, f.result, f.done_at FROM task.web_finds f JOIN up ON up.id = f.id
      WHERE f.space_id = ${spaceId} ORDER BY up.depth DESC`;
  }

  private lines(spaceId: string, id: string | null, limit: number): Promise<WebFindLine[]> {
    return this.sql<WebFindLine[]>`
      SELECT f.*, t.id AS task_id, t.status AS task_status, p.name AS project_name,
        (SELECT n.id FROM task.web_finds n WHERE n.follows_id = f.id) AS next_id,
        (SELECT left(e.body, ${WebFindQuery.STEP_MAX}) FROM task.task_events e
          WHERE e.task_id = t.id AND e.kind IN ('read', 'write') ORDER BY e.id DESC LIMIT 1) AS step
      FROM task.web_finds f
      LEFT JOIN task.tasks t
        ON t.space_id = f.space_id AND t.request_id = ${WebFind.REQUEST_PREFIX} || f.id::text
      LEFT JOIN task.projects p ON p.id = f.project_id
      WHERE f.space_id = ${spaceId} ${
        id === null
          ? this.sql`AND NOT EXISTS (SELECT 1 FROM task.web_finds n WHERE n.follows_id = f.id)`
          : this.sql`AND f.id = ${id}`
      }
      ORDER BY f.id DESC LIMIT ${limit}`;
  }
}
