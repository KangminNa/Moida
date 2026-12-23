import { PartCopyRepository } from '../task/part-copy.repository';
import type { TaskRow } from '../task.tables';
import { ChatRequest } from './chat-request.policy';
import type { RivalRow } from './chat-rival.policy';

// 후보가 있는 회차와 그 후보들 (O4b, docs/허브.md 5t)
export class ChatRivalRepository extends PartCopyRepository {
  /** 대화의 그 회차. 후보를 맡긴 회차가 아니면 null */
  async rivalTurn(spaceId: string, chatId: string, turn: number): Promise<TaskRow | null> {
    const [row] = await this.sql<TaskRow[]>`
      SELECT * FROM task.tasks WHERE space_id = ${spaceId} AND payload ? 'rivals'
        AND request_id = ${ChatRequest.turn(chatId, turn)}`;
    return row ?? null;
  }

  /** 이 일(회차이거나 그 후보)이 속한 후보 회차. 아니면 null */
  async rivalRoot(taskId: string): Promise<{ id: string; chat_id: string; turn: number } | null> {
    const [row] = await this.sql<{ id: string; chat_id: string; turn: number }[]>`
      SELECT turn.id, turn.payload->'chat'->>'chatId' AS chat_id,
        (turn.payload->'chat'->>'turn')::int AS turn
      FROM task.tasks me JOIN task.tasks turn ON turn.id = coalesce(me.parent_id, me.id)
      WHERE me.id = ${taskId} AND turn.payload ? 'rivals'`;
    return row ?? null;
  }

  /** 후보들 (맡긴 차례)과 처음 돈 때 · 쓴 토큰 */
  async rivalRows(turnId: string): Promise<RivalRow[]> {
    const rows = await this.sql<RivalRow[]>`
      SELECT t.id, t.space_id, t.runs_on, t.status, t.payload, t.result, t.title, t.finished_at,
        (SELECT min(r.started_at) FROM task.task_runs r WHERE r.task_id = t.id) AS started_at,
        (SELECT coalesce(sum(e.tokens), 0)::float8 FROM task.task_events e WHERE e.task_id = t.id) AS tokens
      FROM task.tasks t WHERE t.parent_id = ${turnId} AND t.payload ? 'rival'
      ORDER BY t.request_id`;
    return rows;
  }
}
