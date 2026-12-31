import type { ScheduleRunOutcome, ScheduleRunRow } from '../task.tables';

/** 한 차례와 그 일이 있던 대화 */
export type ScheduleRunLine = ScheduleRunRow & { chat_id: string | null };

/** GET api/schedules/:id/runs: 차례마다 마지막 결과 하나 (최근 것부터) */
export class ScheduleRunListView {
  constructor(private readonly rows: readonly Readonly<ScheduleRunLine>[]) {}

  toJSON() {
    return {
      runs: this.rows.map((r) => ({
        id: r.id,
        slot: r.slot.toISOString(),
        outcome: r.outcome,
        note: r.note,
        taskId: r.task_id,
        chatId: r.chat_id,
        at: r.created_at.toISOString(),
      })),
    };
  }
}

/** run_result · run_held의 답: 그 차례의 지금 결과. 스케줄의 일이 아니면 null */
export class RunNotedView {
  constructor(private readonly outcome: ScheduleRunOutcome | null) {}

  toJSON() {
    return { outcome: this.outcome };
  }
}
