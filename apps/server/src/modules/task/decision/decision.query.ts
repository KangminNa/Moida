import { Injectable } from '@nestjs/common';
import { Actor, AgentActor, BaseQuery, RuleViolation, ValueList } from '../../platform';
import { DECISION_KIND } from '../task.tables';
import type { DecisionListInput } from './decision.input';
import { DecisionListView, type DecisionScoredRow } from './decision.view';

// 판단 읽기 (MCP decisions, 작업 토큰): 같은 공간의 지난 판단과 붙은 점수의 평균. 에이전트가 다음 판단의 참고로 쓴다.
// here면 지금 일의 대화(맨 위 작업의 대화)의 것만
@Injectable()
export class DecisionQuery extends BaseQuery {
  async list(actor: Actor, req: DecisionListInput): Promise<DecisionListView> {
    const agent = AgentActor.require(actor);
    if (req.kind !== null && !ValueList.has(DECISION_KIND, req.kind))
      throw new RuleViolation(`판단 종류는 ${DECISION_KIND.join(' · ')} 중 하나예요`);
    const chatId = req.here ? await this.chatOf(agent.taskId) : null;
    if (req.here && chatId === null) return new DecisionListView([]);
    const rows = await this.sql<DecisionScoredRow[]>`
      SELECT d.*, (SELECT round(avg(o.score))::int FROM task.decision_outcomes o
                   WHERE o.decision_id = d.id) AS score
      FROM task.decisions d
      WHERE d.space_id = ${agent.spaceId}
        AND (${req.kind}::text IS NULL OR d.kind = ${req.kind})
        AND (${req.code}::text IS NULL OR d.code = ${req.code})
        AND (${chatId}::uuid IS NULL OR d.chat_id = ${chatId}::uuid)
      ORDER BY d.created_at DESC LIMIT ${req.limit}`;
    return new DecisionListView(rows);
  }

  /** 작업의 맨 위 작업이 가리키는 대화 */
  private async chatOf(taskId: string): Promise<string | null> {
    const [row] = await this.sql<{ chat_id: string | null }[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, 0 AS step FROM task.tasks WHERE id = ${taskId}
        UNION ALL
        SELECT t.id, t.parent_id, up.step + 1 FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      )
      SELECT root.payload->'chat'->>'chatId' AS chat_id FROM task.tasks root
      WHERE root.id = (SELECT id FROM up ORDER BY step DESC LIMIT 1)`;
    return row?.chat_id ?? null;
  }
}
