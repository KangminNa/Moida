import type { ScheduleRow, ScheduleRunOutcome } from '../task.tables';

/** 함께 읽은 지금 도는 일과 지난 실행 (최근 것부터) */
export type ScheduleOfAppLine = ScheduleRow & {
  /** 끝나지 않은 일: running 하는 중 · waiting 승인이나 답을 기다림 · queued 곧 시작. 없으면 null */
  doing: string | null;
  runs: { slot: string; outcome: ScheduleRunOutcome; note: string }[] | null;
};

/** MCP schedules_here의 답 (Moida 앱의 자동화 화면) */
export class SchedulesOfAppView {
  constructor(private readonly rows: readonly Readonly<ScheduleOfAppLine>[]) {}

  toJSON() {
    return {
      schedules: this.rows.map((r) => ({
        schedule_id: r.id,
        version: r.version,
        title: r.title,
        instruction: r.instruction,
        rules: r.rules,
        enabled: r.enabled,
        trigger: r.trigger,
        mode: r.mode,
        at_minute: r.at_minute,
        weekdays: r.weekdays,
        every_hours: r.every_hours,
        every_minutes: r.every_minutes,
        run_at: r.run_at?.toISOString() ?? null,
        time_zone: r.time_zone,
        grace_minutes: r.grace_minutes,
        next_run_at: r.next_run_at?.toISOString() ?? null,
        late_from: r.late_from?.toISOString() ?? null,
        chat_id: r.chat_id,
        doing: r.doing,
        runs: (r.runs ?? []).map((run) => ({ ...run, slot: new Date(run.slot).toISOString() })),
      })),
    };
  }
}
