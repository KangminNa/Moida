import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import { Task } from '../task/task';
import {
  type OutsideAgentLine,
  OutsideAgentListView,
  OutsideAgentView,
} from './outside-agent.view';
import { OutsideRoute } from './outside-route.policy';

// 바깥 에이전트 읽기 (2026-12-11 O1, 관리자만): 지운 에이전트의 것은 빼고, 최근 24시간에 맡은 수와 지금 쓸 길을 함께
@Injectable()
export class OutsideAgentQuery extends BaseQuery {
  async list(actor: Actor): Promise<OutsideAgentListView> {
    actor.assertOwner();
    const rows = await this.lines(actor.requireSpace(), null);
    return new OutsideAgentListView(rows.map((r) => OutsideAgentQuery.view(r)));
  }

  async one(actor: Actor, id: string): Promise<OutsideAgentView> {
    actor.assertOwner();
    const [row] = await this.lines(actor.requireSpace(), id);
    if (!row) throw new NotFound('바깥 에이전트를 찾을 수 없어요');
    return OutsideAgentQuery.view(row);
  }

  private lines(spaceId: string, id: string | null): Promise<OutsideAgentLine[]> {
    const since = OutsideRoute.since(new Date());
    return this.sql<OutsideAgentLine[]>`
      SELECT o.*, a.name, a.tool, a.status,
        (SELECT count(*)::int FROM task.tasks t
          WHERE t.agent_id = o.agent_id AND t.kind = ${OutsideRoute.KIND} AND t.created_at >= ${since}) AS used
      FROM task.outside_agents o JOIN task.agents a ON a.id = o.agent_id
      WHERE o.space_id = ${spaceId} AND a.deleted_at IS NULL
        ${id === null ? this.sql`` : this.sql`AND o.id = ${id}`}
      ORDER BY o.created_at`;
  }

  private static view(row: OutsideAgentLine): OutsideAgentView {
    return new OutsideAgentView(row, OutsideRoute.pathOf(row));
  }
}
