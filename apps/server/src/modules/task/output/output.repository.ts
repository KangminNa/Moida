import { Rule, TableRepository } from '../../platform';
import { outputs } from '../task.schema';
import type { OutputRow } from '../task.tables';
import { Output } from './output';

// task.outputs ↔ Output. 한도를 세는 읽기와 휴지통 비우기도 여기에 둔다 (잠근 채로 세야 하는 것들).
export class OutputRepository extends TableRepository<OutputRow, Output> {
  protected readonly table = outputs;
  protected readonly noun = '결과물';
  protected override readonly dueWake = [Output.PURGE_JOB, ['purge_after']] as const;

  protected toEntity(row: OutputRow): Output {
    return Output.restore(row);
  }

  /**
   * 공간의 결과물 받기를 하나씩 줄 세운다: 동시에 올려도 한도를 넘지 않게.
   * 공간마다 줄이 하나 있는 표가 없어 advisory 잠금으로 건다 (트랜잭션이 끝나면 풀린다)
   */
  async lockSpace(spaceId: string): Promise<void> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.outputs:${spaceId}`}, 0))`;
  }

  /** 같은 실행이 같은 이름으로 이미 올린 것 */
  findInRun(runId: string, name: string): Promise<Output | null> {
    return this.findOne({ run_id: runId, name });
  }

  /** 공간의 결과물을 모두 더한 바이트 (휴지통 포함: 지울 때까지 디스크를 쓴다) */
  async usedBytes(spaceId: string): Promise<number> {
    const [row] = await this.sql<{ bytes: string | null }[]>`
      SELECT sum(size_bytes) AS bytes FROM task.outputs WHERE space_id = ${spaceId}`;
    return Number(row?.bytes ?? 0);
  }

  /** 실행 한 번이 올린 수와 바이트 */
  async runTotals(runId: string): Promise<readonly [number, number]> {
    const [row] = await this.sql<{ files: string; bytes: string | null }[]>`
      SELECT count(*) AS files, sum(size_bytes) AS bytes FROM task.outputs WHERE run_id = ${runId}`;
    return [Number(row?.files ?? 0), Number(row?.bytes ?? 0)];
  }

  /**
   * 대화의 일(회차 · 덧붙인 말의 답 · 검토와 그 아래 작업)이 만든, 아직 카드에 실리지 않은 결과물 (휴지통 제외)
   */
  async uncardedInChat(spaceId: string, chatId: string): Promise<readonly Output[]> {
    const rows = await this.sql<OutputRow[]>`
      WITH RECURSIVE tree AS (
        SELECT id FROM task.tasks
        WHERE space_id = ${spaceId} AND request_id LIKE ${`chat:${chatId}:%`}
        UNION ALL
        SELECT t.id FROM task.tasks t JOIN tree ON t.parent_id = tree.id
      )
      SELECT * FROM task.outputs
      WHERE task_id IN (SELECT id FROM tree)
        AND card_id IS NULL AND deleted_at IS NULL AND NOT shot
      ORDER BY id FOR UPDATE`;
    return rows.map((r) => this.toEntity(r));
  }

  /**
   * 일이 묶인 프로젝트 (F2): 맨 위 일의 대화 · 스케줄 · 일감의 프로젝트. 없으면 null.
   * name은 보관하지 않은 프로젝트만 (보관했으면 null, `Output.fileTo`)
   */
  async projectOf(
    spaceId: string,
    taskId: string | null,
  ): Promise<{ id: string; name: string | null } | null> {
    if (taskId === null) return null;
    const [row] = await this.sql<{ id: string; name: string | null }[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, payload, 0 AS step FROM task.tasks WHERE id = ${taskId} AND space_id = ${spaceId}
        UNION ALL
        SELECT t.id, t.parent_id, t.payload, up.step + 1 FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      ), root AS (SELECT payload FROM up ORDER BY step DESC LIMIT 1),
      found AS (
        SELECT coalesce(c.project_id, s.project_id, w.project_id) AS project_id
        FROM root
        LEFT JOIN task.chats c ON c.space_id = ${spaceId} AND c.deleted_at IS NULL
          AND c.id::text = root.payload->'chat'->>'chatId'
        LEFT JOIN task.schedules s ON s.space_id = ${spaceId} AND s.id::text = root.payload->'schedule'->>'id'
        LEFT JOIN task.work_items w ON w.space_id = ${spaceId} AND w.id::text = root.payload->>'work_item_id')
      SELECT p.id::text AS id, CASE WHEN p.archived_at IS NULL THEN p.name END AS name
      FROM found JOIN task.projects p ON p.id = found.project_id AND p.space_id = ${spaceId}`;
    return row ?? null;
  }

  /** 대화의 일과 그 아래 일이 낸 결과물 모두 (휴지통 · 화면 찍기 제외, F2의 프로젝트로 열기) */
  async allInChat(spaceId: string, chatId: string): Promise<readonly Output[]> {
    const rows = await this.sql<OutputRow[]>`
      WITH RECURSIVE tree AS (
        SELECT id FROM task.tasks
        WHERE space_id = ${spaceId} AND request_id LIKE ${`chat:${chatId}:%`}
        UNION ALL
        SELECT t.id FROM task.tasks t JOIN tree ON t.parent_id = tree.id
      )
      SELECT * FROM task.outputs
      WHERE task_id IN (SELECT id FROM tree) AND deleted_at IS NULL AND NOT shot
      ORDER BY id LIMIT 500`;
    return rows.map((r) => this.toEntity(r));
  }

  /** 카드에 실린 결과물 (휴지통 제외), id 순서로 잠근다 */
  lockInCard(cardId: string): Promise<readonly Output[]> {
    return this.find({ card_id: cardId, deleted_at: null }, { order: ['id'], lock: true });
  }

  /** 지금 지운다 (휴지통에서 바로 지우기) */
  async remove(output: Output): Promise<void> {
    await this.deleteRows(outputs, { id: output.id });
  }

  /** 휴지통 기간이 지난 줄을 지운다. 지운 수 */
  purgeExpired(now: Date): Promise<number> {
    return this.deleteRows(outputs, { purge_after: Rule.before(now) });
  }

  /** 휴지통이 아닌 것만 골라 잠근다 (보관함의 일괄 지우기, 2026-11-23) */
  lockLive(spaceId: string, ids: readonly string[]): Promise<Output[]> {
    return this.find(
      { space_id: spaceId, id: [...ids], deleted_at: null },
      { order: ['id'], lock: true },
    );
  }
}
