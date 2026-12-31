import { BaseEntity, TableEntity } from '../../platform';
import type { ScheduleRunNew, ScheduleRunOutcome, ScheduleRunRow } from '../task.tables';

/** 어느 스케줄의 어느 차례인가. 건너뛴 차례에는 일이 없다 */
export interface ScheduleRunPlace {
  readonly spaceId: string;
  readonly scheduleId: string;
  readonly slot: Date;
  readonly taskId: string | null;
}

// 스케줄이 한 번 돈 결과 한 줄 (task.schedule_runs, 추가만, 2026-12-31, docs/허브.md 8r장).
//   done 끝남 · nothing 새것이 없어 조용히 넘어감 · held 보내기 직전에 멈춰 둠 · skipped 건너뜀 · failed 실패
// 멈춰 둔 차례는 사람이 누르면 끝남이나 건너뜀 줄이 하나 더 붙고, 그 차례의 마지막 줄이 지금 결과다
export class ScheduleRun extends TableEntity<ScheduleRunRow, ScheduleRunNew> {
  static readonly DONE = 'done';
  static readonly NOTHING = 'nothing';
  static readonly HELD = 'held';
  static readonly SKIPPED = 'skipped';
  static readonly FAILED = 'failed';
  static readonly NOTE_MAX = 300;
  private static readonly REPEAT_MS = 20 * 3_600_000;
  /** Moda가 남기는 결과 (run_result) */
  static readonly TOLD = ['done', 'nothing', 'held', 'failed'] as const;
  /** Moida 앱이 남기는 결과 (run_held): 멈춰 둠, 사람이 누른 보내기 · 넘기기 */
  static readonly PRESSED = ['held', 'done', 'skipped'] as const;

  static open(
    at: ScheduleRunPlace,
    outcome: ScheduleRunOutcome,
    note: string,
    now: Date,
  ): ScheduleRun {
    const line = note.replace(/\s+/g, ' ').trim();
    return new ScheduleRun(
      {
        id: BaseEntity.newId(),
        space_id: at.spaceId,
        schedule_id: at.scheduleId,
        slot: at.slot,
        task_id: at.taskId,
        outcome,
        note:
          line.length > ScheduleRun.NOTE_MAX ? `${line.slice(0, ScheduleRun.NOTE_MAX - 1)}…` : line,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: ScheduleRunRow): ScheduleRun {
    return new ScheduleRun(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get scheduleId(): string {
    return this.row.schedule_id;
  }

  get outcome(): ScheduleRunOutcome {
    return this.row.outcome;
  }

  /** 사람에게 "답이 왔어요"를 보내지 않는 결과인가: 새것이 없었거나 (조용히), 멈춰 뒀다 (따로 알린다) */
  static quiet(outcome: ScheduleRunOutcome | null): boolean {
    return outcome === ScheduleRun.NOTHING || outcome === ScheduleRun.HELD;
  }

  /** 같은 까닭으로 잇달아 건너뛴 것인가: 5분마다 도는 스케줄이 하루 한도에 닿으면 한 줄이면 된다 */
  repeats(outcome: ScheduleRunOutcome, note: string, now: Date): boolean {
    const { outcome: last, note: said, created_at: at } = this.row;
    if (last !== ScheduleRun.SKIPPED || outcome !== last || said !== note) return false;
    return now.getTime() - at.getTime() < ScheduleRun.REPEAT_MS;
  }
}
