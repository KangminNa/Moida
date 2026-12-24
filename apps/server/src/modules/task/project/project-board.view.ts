import type { ScheduleRow } from '../task.tables';

// 프로젝트 화면의 자동화 (C, docs/작업장.md 17.4). 웹이 `import type`으로 가져온다.

/** 프로젝트에 건 자동화: 이 프로젝트에 건 스케줄 (모듈의 반복 작업은 뉴스레터와 함께 2026-12-06에 없앴다) */
export class ProjectAutomationsView {
  constructor(private readonly schedules: readonly Readonly<ScheduleRow>[]) {}

  toJSON() {
    return {
      automations: this.schedules.map((r) => ({
        key: `schedule:${r.id}`,
        title: r.title,
        source: 'schedule' as const,
        mode: r.mode,
        enabled: r.enabled,
        nextRunAt: r.next_run_at?.toISOString() ?? null,
        lastRunAt: r.last_run_at?.toISOString() ?? null,
        href: '/admin/schedules',
      })),
    };
  }
}
