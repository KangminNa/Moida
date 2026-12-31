import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import { schedules } from '../task.schema';
import type { ScheduleRunsInput } from './schedule-run.input';
import { type ScheduleRunLine, ScheduleRunListView } from './schedule-run.view';

// 스케줄의 실행 기록 읽기 (2026-12-31, docs/허브.md 8r장). 관리자만
@Injectable()
export class ScheduleRunQuery extends BaseQuery {
  private static readonly MAX = 30;

  async list(actor: Actor, { scheduleId }: ScheduleRunsInput): Promise<ScheduleRunListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    if (!(await this.exists(schedules, { space_id: spaceId, id: scheduleId })))
      throw new NotFound('스케줄을 찾을 수 없어요');
    return new ScheduleRunListView(
      await this.sql<ScheduleRunLine[]>`
        SELECT r.*, t.payload->'chat'->>'chatId' AS chat_id FROM (
          SELECT DISTINCT ON (slot) * FROM task.schedule_runs
          WHERE schedule_id = ${scheduleId} ORDER BY slot DESC, id DESC LIMIT ${ScheduleRunQuery.MAX}
        ) r LEFT JOIN task.tasks t ON t.id = r.task_id
        ORDER BY r.slot DESC`,
    );
  }
}
