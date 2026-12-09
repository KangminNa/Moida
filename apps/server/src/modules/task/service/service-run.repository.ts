import { TableRepository } from '../../platform';
import { ChatRequest } from '../chat/chat-request.policy';
import { serviceRuns } from '../task.schema';
import type { ServiceRunRow } from '../task.tables';
import type { CostRow } from '../usage/run-cost.policy';
import { ServiceRun } from './service-run';

// task.service_runs ↔ ServiceRun (바깥 연결, 2026-12-07): 키마다 만든 차례의 큐.
// 큐를 바꾸는 쪽(넣기 · 꺼내기 · 거두기 · 끊기)은 먼저 키마다 잠근다 (lockQueue)
export class ServiceRunRepository extends TableRepository<ServiceRunRow, ServiceRun> {
  protected readonly table = serviceRuns;
  protected readonly noun = '바깥 요청';

  protected toEntity(row: ServiceRunRow): ServiceRun {
    return ServiceRun.restore(row);
  }

  /** 키 하나의 큐를 줄 세운다. 트랜잭션이 끝나면 풀린다 */
  async lockQueue(keyId: string): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.service_runs:${keyId}`}, 0))`;
  }

  /** 같은 키의 같은 requestId (다시 보낸 요청) */
  sent(keyId: string, requestId: string): Promise<ServiceRun | null> {
    return this.findOne({ key_id: keyId, request_id: requestId });
  }

  /** 키의 도는 요청 수와 기다리는 요청 수 */
  async counts(keyId: string): Promise<{ running: number; waiting: number }> {
    const [row] = await this.sql<{ running: number; waiting: number }[]>`
      SELECT count(*) FILTER (WHERE status = 'running')::int AS running,
        count(*) FILTER (WHERE status = 'queued')::int AS waiting
      FROM task.service_runs WHERE key_id = ${keyId} AND status IN ('queued', 'running')`;
    return { running: Number(row?.running ?? 0), waiting: Number(row?.waiting ?? 0) };
  }

  /** 끝나지 않은 요청 (큐 차례대로, 잠금) */
  async lockOpen(keyId: string): Promise<ServiceRun[]> {
    const rows = await this.sql<ServiceRunRow[]>`
      SELECT * FROM task.service_runs
      WHERE key_id = ${keyId} AND status IN ('queued', 'running')
      ORDER BY created_at, id FOR UPDATE`;
    return rows.map((r) => ServiceRun.restore(r));
  }

  /** 그 대화를 연 도는 요청 (잠금). 바깥 요청의 대화가 아니거나 끝났으면 null */
  async lockRunningByChat(spaceId: string, chatId: string): Promise<ServiceRun | null> {
    const [row] = await this.sql<ServiceRunRow[]>`
      SELECT * FROM task.service_runs
      WHERE space_id = ${spaceId} AND chat_id = ${chatId} AND status = 'running' FOR UPDATE`;
    return row ? ServiceRun.restore(row) : null;
  }

  /** 대화의 도는 요청 (잠그지 않고 읽기만) */
  runningByChat(spaceId: string, chatId: string): Promise<ServiceRun | null> {
    return this.findOne({ space_id: spaceId, chat_id: chatId, status: 'running' });
  }

  /** 키의 요청 하나 (남의 키의 것은 null) */
  ofKey(keyId: string, id: string, lock: boolean): Promise<ServiceRun | null> {
    return this.findOne({ id, key_id: keyId }, { lock });
  }

  /** 기다리는 요청의 차례 (1이면 다음). 기다리는 중이 아니면 null */
  async positionOf(run: ServiceRun): Promise<number | null> {
    if (run.status !== 'queued') return null;
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM task.service_runs me
        JOIN task.service_runs r ON r.key_id = me.key_id AND r.status = 'queued'
         AND (r.created_at, r.id) <= (me.created_at, me.id)
      WHERE me.id = ${run.id}`;
    return Number(row?.n ?? 1);
  }

  /** 키의 바깥 요청 대화들(과 그 아래 일)이 since 뒤에 시작한 실행 (비용 합, CostRow). chatId를 주면 그 대화만 */
  costSince(keyId: string, since: Date, chatId: string | null = null): Promise<CostRow[]> {
    return this.sql<CostRow[]>`
      WITH RECURSIVE tree AS (
        SELECT t.id FROM task.chats c
          JOIN task.tasks t ON t.space_id = c.space_id
           AND t.request_id LIKE ${ChatRequest.TURN_PREFIX} || c.id::text || ':%'
        WHERE c.service_key_id = ${keyId} AND (${chatId}::uuid IS NULL OR c.id = ${chatId}::uuid)
        UNION ALL
        SELECT k.id FROM task.tasks k JOIN tree ON k.parent_id = tree.id
      )
      SELECT u.tool, u.model, u.method, (u.cost_micros IS NOT NULL) AS reported,
        count(*)::int AS runs,
        sum(u.input_tokens)::bigint AS input_tokens, sum(u.output_tokens)::bigint AS output_tokens,
        sum(u.cache_read_tokens)::bigint AS cache_read_tokens,
        sum(u.cache_write_tokens)::bigint AS cache_write_tokens,
        sum(u.cost_micros)::bigint AS cost_micros
      FROM tree JOIN task.run_usage u ON u.task_id = tree.id
      WHERE u.started_at >= ${since}
      GROUP BY u.tool, u.model, u.method, (u.cost_micros IS NOT NULL)`;
  }

  /**
   * 일들 가운데 API 키 엔진으로만 도는 것 (일을 빌려 줄 때): 맨 위 일의 대화가 바깥 요청의 대화(service_key_id)인 것.
   * 대화를 휴지통에 넣어도 그대로 (돈을 내는 길이 바뀌지 않게, 원칙 9)
   */
  async keyedTasks(spaceId: string, taskIds: readonly string[]): Promise<Set<string>> {
    if (taskIds.length === 0) return new Set();
    const rows = await this.sql<{ id: string }[]>`
      WITH RECURSIVE up AS (
        SELECT id AS start, parent_id, payload, 0 AS step FROM task.tasks
        WHERE space_id = ${spaceId} AND id = ANY(${taskIds as string[]}::uuid[])
        UNION ALL
        SELECT up.start, t.parent_id, t.payload, up.step + 1
        FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      )
      SELECT up.start AS id FROM up
        JOIN task.chats c ON c.space_id = ${spaceId} AND c.id::text = up.payload->'chat'->>'chatId'
      WHERE up.parent_id IS NULL AND c.service_key_id IS NOT NULL`;
    return new Set(rows.map((r) => r.id));
  }
}
