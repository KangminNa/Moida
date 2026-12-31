import { ChangeSignal, TableRepository } from '../../platform';
import { ScheduleRequest } from '../schedule/schedule-request.policy';
import { scheduleRuns } from '../task.schema';
import type { ScheduleRunOutcome, ScheduleRunRow, TaskRow } from '../task.tables';
import { ScheduleRun, type ScheduleRunPlace } from './schedule-run';

/** 스케줄이 맡긴 일과 그 대화 */
export type ScheduledTask = ScheduleRunPlace & {
  readonly taskId: string;
  readonly chatId: string | null;
  readonly status: string;
  readonly runsOn: string | null;
  readonly result: Readonly<Record<string, unknown>> | null;
};

// task.schedule_runs ↔ ScheduleRun (추가만)
export class ScheduleRunRepository extends TableRepository<ScheduleRunRow, ScheduleRun> {
  protected readonly table = scheduleRuns;
  protected readonly noun = '실행 기록';
  /** 변경 신호의 주제 (id = 스케줄) */
  private static readonly SIGNAL = 'task.schedule.ran';

  protected toEntity(row: ScheduleRunRow): ScheduleRun {
    return ScheduleRun.restore(row);
  }

  protected override async saveParts(run: ScheduleRun): Promise<void> {
    const { spaceId, scheduleId } = run;
    await ChangeSignal.send(this.sql, [
      new ChangeSignal(spaceId, ScheduleRunRepository.SIGNAL, scheduleId),
    ]);
  }

  /** 이 일(하위 작업이면 맨 위 일)을 맡긴 스케줄의 차례. 스케줄의 일이 아니면 null */
  async placeOf(spaceId: string, taskId: string): Promise<ScheduledTask | null> {
    const [row] = await this.sql<
      (Pick<TaskRow, 'id' | 'status' | 'runs_on' | 'result'> & {
        request: string | null;
        chat: string | null;
      })[]
    >`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, 0 AS step FROM task.tasks
        WHERE space_id = ${spaceId} AND id = ${taskId}
        UNION ALL
        SELECT t.id, t.parent_id, up.step + 1 FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      )
      SELECT id, status, runs_on, result, coalesce(payload->'chat'->>'requestId', request_id) AS request,
             payload->'chat'->>'chatId' AS chat
      FROM task.tasks WHERE id = (SELECT id FROM up ORDER BY step DESC LIMIT 1)`;
    const scheduleId = ScheduleRequest.sourceOf(row?.request ?? null);
    const slot = ScheduleRequest.slotOf(row?.request ?? null);
    if (!row || scheduleId === null || slot === null) return null;
    return {
      spaceId,
      scheduleId,
      slot,
      taskId: row.id,
      chatId: row.chat,
      status: row.status,
      runsOn: row.runs_on,
      result: row.result as ScheduledTask['result'],
    };
  }

  /** 그 일의 지금 결과. 아직 없으면 null */
  async outcomeOf(taskId: string): Promise<ScheduleRunOutcome | null> {
    const [run] = await this.find({ task_id: taskId }, { order: ['id desc'], limit: 1 });
    return run?.outcome ?? null;
  }

  /** 그 스케줄의 마지막 줄 */
  async last(scheduleId: string): Promise<ScheduleRun | null> {
    const [run] = await this.find({ schedule_id: scheduleId }, { order: ['id desc'], limit: 1 });
    return run ?? null;
  }
}
