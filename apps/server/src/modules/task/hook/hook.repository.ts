import { TableRepository } from '../../platform';
import { hookBlocks, hookSets } from '../task.schema';
import type { HookBlockRow, HookSetRow, HookSetSource } from '../task.tables';
import { HookBlock } from './hook-block';
import { HookSet } from './hook-set';

// task.hook_sets ↔ HookSet. 출처마다 한 줄이라 (공간 · 프로젝트 · 출처)로 잠근다
export class HookSetRepository extends TableRepository<HookSetRow, HookSet> {
  protected readonly table = hookSets;
  protected readonly noun = '훅';

  protected toEntity(row: HookSetRow): HookSet {
    return HookSet.restore(row);
  }

  /** 그 출처의 훅을 잠근다. 아직 없으면 null */
  async lockOf(
    spaceId: string,
    projectId: string | null,
    source: HookSetSource,
  ): Promise<HookSet | null> {
    const [row] = await this.sql<HookSetRow[]>`
      SELECT * FROM task.hook_sets
      WHERE space_id = ${spaceId} AND source = ${source}
        AND project_id IS NOT DISTINCT FROM ${projectId}::uuid
      FOR UPDATE`;
    return row ? this.toEntity(row) : null;
  }
}

// task.hook_blocks ↔ HookBlock (추가만)
export class HookBlockRepository extends TableRepository<HookBlockRow, HookBlock> {
  protected readonly table = hookBlocks;
  protected readonly noun = '훅 기록';

  protected toEntity(row: HookBlockRow): HookBlock {
    return HookBlock.restore(row);
  }
}
