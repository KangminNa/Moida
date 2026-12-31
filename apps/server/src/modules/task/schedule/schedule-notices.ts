import { type Idempotency, NoticeKind, Notices, type Sql } from '../../platform';
import { TaskNotices } from '../task-notices';
import type { Schedule } from './schedule';

/** 스케줄이 알리는 것. 부르는 쪽의 트랜잭션에서 (ScheduleService가 300줄을 넘지 않게 뗐다) */
export class ScheduleNotices {
  constructor(private readonly tx: Sql) {}

  /** 잇달아 실패해 끈 레시피 (바로 알림) */
  async stopped(schedule: Schedule, failed: number): Promise<void> {
    await new Notices(this.tx).post({
      ...ScheduleNotices.of(schedule, 'schedule-stopped'),
      kind: TaskNotices.SCHEDULE_STOPPED,
      severity: NoticeKind.IMMEDIATE,
      title: `${schedule.title}: ${failed}번 잇달아 실패해 껐어요`,
      body: '실패한 작업의 까닭을 보고 고친 뒤 다시 켜 주세요',
    });
  }

  /** 한 시간 넘게 시작하지 못한 차례를 한 번 알린다 */
  async late(schedule: Schedule, slot: Date, once: Idempotency): Promise<void> {
    if (await once.previous()) return;
    await new Notices(this.tx).post({
      ...ScheduleNotices.of(schedule, 'schedule-late'),
      kind: TaskNotices.SCHEDULE_LATE,
      severity: NoticeKind.IMMEDIATE,
      title: `${schedule.title}: 한 시간 넘게 시작하지 못했어요`,
      body: '앞 일이 끝나지 않았거나 Moda 에이전트가 쉬는 중이에요. 시작할 수 있으면 바로 돌려요',
    });
    await once.remember({ late: slot.toISOString() });
  }

  /** 건너뛴 차례 (기록만). 스케줄마다 한 줄이라 읽기 전까지 쌓이지 않는다 */
  async skipped(schedule: Schedule, title: string): Promise<void> {
    await new Notices(this.tx).post({
      ...ScheduleNotices.of(schedule, 'schedule-skipped'),
      kind: TaskNotices.SCHEDULE_SKIPPED,
      severity: NoticeKind.LOG,
      title: `${schedule.title}: ${title}`,
      body: null,
    });
  }

  private static of(schedule: Schedule, group: string) {
    return {
      space_id: schedule.spaceId,
      link: '/admin/schedules',
      group_key: `${group}:${schedule.id}`,
      data: { scheduleId: schedule.id },
    };
  }
}
