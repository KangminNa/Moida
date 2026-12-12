import { TableRepository } from '../../platform';
import { Task } from '../task/task';
import { outsideAgents } from '../task.schema';
import type { OutsideAgentRow } from '../task.tables';
import { OutsideAgent } from './outside-agent';
import { OutsideRoute } from './outside-route.policy';

// task.outside_agents ↔ OutsideAgent (2026-12-11 O1). 잠그는 순서: 바깥 에이전트 → 에이전트 (만들 때는 에이전트를 먼저 넣는다)
export class OutsideAgentRepository extends TableRepository<OutsideAgentRow, OutsideAgent> {
  protected readonly table = outsideAgents;
  protected readonly noun = '바깥 에이전트';

  protected toEntity(row: OutsideAgentRow): OutsideAgent {
    return OutsideAgent.restore(row);
  }

  /** 공간의 바깥 에이전트 모두 (맡기기 · 빌려 주기에서 담당을 가를 때) */
  ofSpace(spaceId: string): Promise<OutsideAgent[]> {
    return this.find({ space_id: spaceId }, { order: ['created_at'] });
  }

  /** 공간의 바깥 에이전트와 에이전트마다 최근 24시간에 맡은 outside 일 수 (맡기기) */
  async withUse(spaceId: string, now: Date): Promise<[OutsideAgent[], Map<string, number>]> {
    return [await this.ofSpace(spaceId), await this.usedSince(spaceId, OutsideRoute.since(now))];
  }

  /** 에이전트마다 최근 24시간에 맡은 outside 일 수 (하루 한도) */
  private async usedSince(spaceId: string, since: Date): Promise<Map<string, number>> {
    const rows = await this.sql<{ agent_id: string; n: number }[]>`
      SELECT agent_id, count(*)::int AS n FROM task.tasks
      WHERE space_id = ${spaceId} AND kind = ${OutsideRoute.KIND} AND created_at >= ${since}
        AND agent_id IS NOT NULL
      GROUP BY agent_id`;
    return new Map(rows.map((r) => [r.agent_id, r.n]));
  }

  /** 이 공간의 API 커넥터 · 외부 도구인가 (고른 길의 id) */
  async owns(spaceId: string, kind: 'api' | 'mcp', id: string): Promise<boolean> {
    const rows =
      kind === 'api'
        ? await this
            .sql`SELECT 1 FROM task.api_connectors WHERE id = ${id} AND space_id = ${spaceId}`
        : await this
            .sql`SELECT 1 FROM task.external_tools WHERE id = ${id} AND space_id = ${spaceId}`;
    return rows.length > 0;
  }
}
