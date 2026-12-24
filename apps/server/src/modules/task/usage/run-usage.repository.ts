import { BaseRepository, type Row } from '../../platform';
import { ChatRequest } from '../chat/chat-request.policy';
import type { CostRow } from './run-cost.policy';
import type { RunUsage } from './run-usage';

/** 비용을 모은 한 줄에 묶은 열쇠 (에이전트별 · 대화의 회차별) */
export interface AgentCostRow extends CostRow {
  agent_id: string | null;
  agent: string | null;
}

export interface TurnCostRow extends CostRow {
  turn: number | null;
}

// task.run_usage: 실행마다 지금까지의 합 한 줄 (RunUsage). 비용을 읽는 묶음 SQL도 여기 (UsageQuery · ChatQuery가 쓴다).
// CLI 비용이 있는 실행과 없는 실행은 따로 묶는다: 있으면 그 값, 없으면 가격표로 계산한다 (RunCost)
export class RunUsageRepository extends BaseRepository<RunUsage> {
  protected toEntity(_row: Row): RunUsage {
    throw new Error('run_usage는 묶어서만 읽는다');
  }

  /**
   * 그 실행(runId)에 합을 적는다 (덮어쓰기). 알리지 않는 옛 러너면 그 러너의 이 작업의 마지막 실행에. 엔진은 작업이 쓴 엔진,
   * 에이전트는 실행의 에이전트. 실행이 없으면(옛 기록) 아무것도 하지 않는다
   */
  async save(
    taskId: string,
    runnerId: string,
    tool: string,
    usage: RunUsage,
    now: Date,
    runId: string | null = null,
  ) {
    const f = usage.fields;
    await this.sql`
      INSERT INTO task.run_usage (run_id, space_id, task_id, agent_id, tool, model, method,
        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_micros, started_at, updated_at)
      SELECT r.id, r.space_id, r.task_id, r.agent_id, ${tool}, ${f.model}, ${f.method},
        ${f.input_tokens}, ${f.output_tokens}, ${f.cache_read_tokens}, ${f.cache_write_tokens},
        ${f.cost_micros}, r.started_at, ${now}
      FROM task.task_runs r WHERE r.task_id = ${taskId} AND r.runner_id = ${runnerId}
        AND (${runId}::uuid IS NULL OR r.id = ${runId})
      ORDER BY r.seq DESC LIMIT 1
      ON CONFLICT (run_id) DO UPDATE SET
        model = coalesce(EXCLUDED.model, run_usage.model), method = EXCLUDED.method,
        input_tokens = EXCLUDED.input_tokens, output_tokens = EXCLUDED.output_tokens,
        cache_read_tokens = EXCLUDED.cache_read_tokens, cache_write_tokens = EXCLUDED.cache_write_tokens,
        cost_micros = EXCLUDED.cost_micros, updated_at = EXCLUDED.updated_at`;
  }

  /** 공간의 since 뒤에 시작한 실행들을 에이전트 · 엔진 · 모델 · 방식으로 묶는다 (사용량 화면, 이번 달) */
  byAgent(spaceId: string, since: Date): Promise<AgentCostRow[]> {
    return this.sql<AgentCostRow[]>`
      SELECT u.agent_id, a.name AS agent, ${this.sums()}
      FROM task.run_usage u LEFT JOIN task.agents a ON a.id = u.agent_id
      WHERE u.space_id = ${spaceId} AND u.started_at >= ${since}
      GROUP BY u.agent_id, a.name, u.tool, u.model, u.method, (u.cost_micros IS NOT NULL)`;
  }

  /** 대화의 일(회차 · 덧붙인 말의 답 · 검토와 그 아래)의 실행들을 회차 · 엔진 · 모델 · 방식으로 묶는다 */
  inChat(spaceId: string, chatId: string): Promise<TurnCostRow[]> {
    return this.sql<TurnCostRow[]>`
      WITH RECURSIVE tree AS (
        SELECT id, request_id AS root FROM task.tasks
        WHERE space_id = ${spaceId} AND request_id LIKE ${`${ChatRequest.TURN_PREFIX}${chatId}:%`}
        UNION ALL
        SELECT c.id, tree.root FROM task.tasks c JOIN tree ON c.parent_id = tree.id
      )
      SELECT CASE WHEN split_part(tree.root, ':', 3) ~ '^[0-9]+$'
          THEN split_part(tree.root, ':', 3)::int END AS turn, ${this.sums()}
      FROM tree JOIN task.run_usage u ON u.task_id = tree.id
      GROUP BY 1, u.tool, u.model, u.method, (u.cost_micros IS NOT NULL)`;
  }

  /** 묶은 줄의 칸 (CostRow). 같은 트랜잭션의 sql 조각이라 바깥 SQL에 끼워 넣는다 */
  private sums() {
    return this.sql`
      u.tool, u.model, u.method, (u.cost_micros IS NOT NULL) AS reported,
      count(*)::int AS runs,
      sum(u.input_tokens)::bigint AS input_tokens, sum(u.output_tokens)::bigint AS output_tokens,
      sum(u.cache_read_tokens)::bigint AS cache_read_tokens,
      sum(u.cache_write_tokens)::bigint AS cache_write_tokens,
      sum(u.cost_micros)::bigint AS cost_micros`;
  }
}
