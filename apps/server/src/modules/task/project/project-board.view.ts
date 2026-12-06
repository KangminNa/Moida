import type { ScheduleRow } from '../task.tables';

// 프로젝트 화면의 자동화 · 개요 (C, docs/작업장.md 17.4). 웹이 `import type`으로 가져온다.
// 작업 수는 workshop의 것이라 여기 없다: 화면이 api/rooms?projectId=로 따로 읽는다

/** 모듈 자동화 한 줄 (platform ProjectAutomations가 준 모양) */
interface ModuleLine {
  readonly key: string;
  readonly title: string;
  readonly when: string;
  readonly enabled: boolean;
  readonly lastRunAt: Date | null;
  readonly href: string;
}

/** 프로젝트에 건 자동화: 이 프로젝트 · 그 작업에 건 스케줄과 모듈의 반복 작업 (뉴스레터의 수집 · 회차 · 판정 · 제안) */
export class ProjectAutomationsView {
  constructor(
    private readonly schedules: readonly Readonly<ScheduleRow>[],
    private readonly modules: readonly ModuleLine[],
  ) {}

  toJSON() {
    return {
      automations: [
        ...this.schedules.map((r) => ({
          key: `schedule:${r.id}`,
          title: r.title,
          source: 'schedule' as const,
          mode: r.mode,
          roomId: r.room_id,
          enabled: r.enabled,
          nextRunAt: r.next_run_at?.toISOString() ?? null,
          lastRunAt: r.last_run_at?.toISOString() ?? null,
          href: '/admin/schedules',
        })),
        ...this.modules.map((m) => ({
          key: m.key,
          title: m.title,
          source: 'module' as const,
          when: m.when,
          enabled: m.enabled,
          nextRunAt: null,
          lastRunAt: m.lastRunAt?.toISOString() ?? null,
          href: m.href,
        })),
      ],
    };
  }
}

/** 프로젝트 개요의 세 칸: 돌고 있음 · 지켜보는 중(맡긴 일 · 답을 기다림) · 사람 기다림(승인) */
export class ProjectOverviewView {
  constructor(
    private readonly counts: { running: number; watching: number; waiting: number },
    private readonly automations: { enabled: number; total: number },
  ) {}

  toJSON() {
    return { ...this.counts, automations: this.automations };
  }
}
