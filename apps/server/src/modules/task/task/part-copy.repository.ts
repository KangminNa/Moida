import { ChangeSignal, DomainEvent, Outbox } from '../../platform';
import { type PartBase, PartCopy, type PartRow } from './part-copy.policy';
import { Task } from './task';
import { TaskRepository } from './task.repository';

// 나눈 일의 사본이 읽는 작업들 (O4a, docs/허브.md 5s) · 같은 폴더의 일을 하나씩만 빌려주기
export class PartCopyRepository extends TaskRepository {
  /** 그 컴퓨터의 폴더를 정하는 동안 잠근다: 빌려주기와 합치기가 같은 폴더를 함께 쓰지 않게 (트랜잭션이 끝나면 풀림) */
  async lockFolders(hubId: string): Promise<void> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.folders:${hubId}`}, 0))`;
  }

  /** 대화의 회차가 사본에서 돌고 있으면 그 자리 */
  async baseOf(taskId: string): Promise<PartBase | null> {
    const [row] = await this.sql<PartBase[]>`
      SELECT c.id AS "chatId", c.target_hub_id AS "hubId", c.work_dir AS source,
        c.workspace_id AS "workspaceId", c.work_path AS path
      FROM task.tasks t JOIN task.chats c
        ON c.space_id = t.space_id AND c.id::text = t.payload->'chat'->>'chatId'
      WHERE t.id = ${taskId} AND t.depth = 0 AND c.workspace_id IS NOT NULL
        AND c.work_path IS NOT NULL AND t.runs_on = c.target_hub_id`;
    return row ?? null;
  }

  /** 위 작업이 나눈 일 가운데 자기 사본이 있는 것 (만든 차례) */
  async partRows(parentId: string): Promise<PartRow[]> {
    return this.sql<PartRow[]>`
      SELECT id, space_id, runs_on, status, payload FROM task.tasks
      WHERE parent_id = ${parentId} AND payload ? 'part' ORDER BY created_at, id`;
  }

  /** 이 일이 회차면, 같은 대화의 회차들 가운데 나눈 사본이 있는 것 */
  async partedTurns(taskId: string): Promise<{ id: string; own: boolean }[]> {
    return this.sql<{ id: string; own: boolean }[]>`
      SELECT turn.id, turn.id = me.id AS own FROM task.tasks me JOIN task.tasks turn
        ON turn.space_id = me.space_id
        AND turn.request_id LIKE 'chat:' || (me.payload->'chat'->>'chatId') || ':%'
      WHERE me.id = ${taskId} AND me.parent_id IS NULL AND EXISTS (
        SELECT 1 FROM task.tasks k WHERE k.parent_id = turn.id AND k.payload ? 'part')`;
  }

  /** 사본 하나를 쓰는 일들 (원래 일 · 검증 · 고치기). taskId는 그 가운데 하나. workspaceId가 없으면 그 일의 사본 */
  async sharing(taskId: string, workspaceId: string | null = null): Promise<PartRow[]> {
    const parentId = await this.parentOf(taskId);
    const rows = parentId === null ? [] : await this.partRows(parentId);
    const own = PartCopy.of(rows.find((r) => r.id === taskId)?.payload)?.id ?? null;
    const id = workspaceId ?? own;
    return id === null ? [] : rows.filter((r) => PartCopy.of(r.payload)?.id === id);
  }

  /** 그 폴더에서 지금 도는 일이 있는가 */
  async working(hubId: string, dir: string): Promise<boolean> {
    const [row] = await this.sql`
      SELECT 1 FROM task.tasks WHERE status = 'running' AND lease_until IS NOT NULL
        AND runs_on = ${hubId}
        AND coalesce(payload->'chat'->>'workDir', payload->>'workDir') = ${dir} LIMIT 1`;
    return row !== undefined;
  }

  /** 아직 빌려주지 않을 일: 자기 사본이 준비되지 않았거나, 그 폴더에서 다른 일이 돌거나 합치는 중 */
  async heldByFolder(spaceId: string, hubId: string): Promise<string[]> {
    const rows = await this.sql<{ id: string }[]>`
      WITH mine AS (
        SELECT id, status, lease_until, payload->'part'->>'ready' AS ready,
          coalesce(payload->'chat'->>'workDir', payload->>'workDir') AS dir
        FROM task.tasks
        WHERE space_id = ${spaceId} AND runs_on = ${hubId} AND status IN ('queued', 'running')
      ), used AS (
        SELECT dir FROM mine WHERE status = 'running' AND lease_until IS NOT NULL
        UNION
        SELECT payload->'part'->>'into' FROM task.tasks
        WHERE runs_on = ${hubId} AND payload->'part'->>'merge' IN ('waiting', 'checking')
      )
      SELECT id FROM mine WHERE status = 'queued'
        AND (ready = 'false' OR dir IN (SELECT dir FROM used WHERE dir IS NOT NULL))`;
    return rows.map((r) => r.id);
  }

  /** 일마다의 폴더 (한 번에 빌려주는 일끼리도 폴더가 겹치지 않게) */
  async foldersOf(ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const rows = await this.sql<{ id: string; dir: string | null }[]>`
      SELECT id, coalesce(payload->'chat'->>'workDir', payload->>'workDir') AS dir
      FROM task.tasks WHERE id = ANY(${[...ids]}::uuid[])`;
    return new Map(rows.flatMap((r) => (r.dir === null ? [] : [[r.id, r.dir] as const])));
  }

  /** 상태가 그대로인 변화(사본 준비 · 합치기)도 화면이 다시 읽게 한다. 이벤트가 아니라 처리기는 깨우지 않는다 */
  async signal(spaceId: string, taskId: string): Promise<void> {
    await ChangeSignal.send(this.sql, [new ChangeSignal(spaceId, Task.CHANGED, taskId)]);
  }

  /** hub에 사본 만들기 · 합치기를 청한다 */
  async tell(spaceId: string, name: string, data: Readonly<Record<string, unknown>>) {
    await new Outbox(this.sql).publish([new DomainEvent(name, 1, spaceId, data)]);
  }
}
