import { TableRepository } from '../../platform';
import { loopRuns } from '../search.schema';
import type { LoopRunRow } from '../search.tables';
import { LoopRun } from './loop-run';

// search.loop_runs ↔ LoopRun. (공간, 종류, 날)마다 한 줄 (unique): 같은 날 두 번 열지 않게 advisory 잠금 뒤 본다
export class LoopRunRepository extends TableRepository<LoopRunRow, LoopRun> {
  protected readonly table = loopRuns;
  protected readonly noun = '루프 일';

  protected toEntity(row: LoopRunRow): LoopRun {
    return LoopRun.restore(row);
  }

  /** 그날의 그 종류 (잠금). 없으면 null */
  async ofDay(spaceId: string, kind: LoopRunRow['kind'], day: string): Promise<LoopRun | null> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.loop:${spaceId}:${kind}:${day}`}, 0))`;
    return this.findOne({ space_id: spaceId, kind, day }, { lock: true });
  }
}
