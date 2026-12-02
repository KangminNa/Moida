import { TableRepository } from '../../platform';
import { goldenTasks } from '../task.schema';
import type { GoldenTaskRow } from '../task.tables';
import { GoldenTask } from './golden-task';

// task.golden_tasks ↔ GoldenTask (Moda 2 S4a)
export class GoldenTaskRepository extends TableRepository<GoldenTaskRow, GoldenTask> {
  protected readonly table = goldenTasks;
  protected readonly noun = '골든 과제';

  protected toEntity(row: GoldenTaskRow): GoldenTask {
    return GoldenTask.restore(row);
  }

  /** 내리지 않은 과제 수 (공간 advisory 잠금 뒤에 센다: 동시에 올려도 상한을 넘지 않게) */
  async liveCount(spaceId: string): Promise<number> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.golden:${spaceId}`}, 0))`;
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM task.golden_tasks WHERE space_id = ${spaceId} AND status <> 'retired'`;
    return Number(row?.n ?? 0);
  }

  /** 이 일로 이미 과제를 만들었는가 */
  async sourced(spaceId: string, sourceTaskId: string): Promise<boolean> {
    return this.exists(goldenTasks, { space_id: spaceId, source_task_id: sourceTaskId });
  }
}
