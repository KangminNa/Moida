import { ScheduleController } from './schedule/schedule.api';
import { ScheduleJob } from './schedule/schedule.job';
import { ScheduleQuery } from './schedule/schedule.query';
import { ScheduleService } from './schedule/schedule.service';
import { ScheduleRunQuery } from './schedule-run/schedule-run.query';
import { ScheduleRunService } from './schedule-run/schedule-run.service';

// 스케줄과 실행 기록 (docs/허브.md 8r장)을 모듈에 잇는다 (task.module이 길어지지 않게 따로)
// biome-ignore lint/complexity/noStaticOnlyClass: 모듈에 펼치는 목록 한 곳
export class TaskSchedules {
  static readonly PROVIDERS = [
    ScheduleQuery,
    ScheduleService,
    ScheduleJob,
    ScheduleRunQuery,
    ScheduleRunService,
  ] as const;
  static readonly CONTROLLERS = [ScheduleController] as const;
}
