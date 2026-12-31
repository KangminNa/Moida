import { NoticeKind, Notices, type Sql } from '../../platform';
import { ScheduleRepository } from '../schedule/schedule.repository';
import type { ScheduleRunOutcome } from '../task.tables';
import { TaskNotices } from '../task-notices';
import { ScheduleRun, type ScheduleRunPlace } from './schedule-run';
import { type ScheduledTask, ScheduleRunRepository } from './schedule-run.repository';

// 실행 기록 남기기 (2026-12-31, docs/허브.md 8r장). 부르는 쪽의 트랜잭션에서 쓴다:
// 건너뜀은 스케줄을 돌리는 ScheduleService가, 나머지는 ScheduleRunService가 남긴다
export class ScheduleRuns {
  private readonly runs: ScheduleRunRepository;

  constructor(private readonly tx: Sql) {
    this.runs = new ScheduleRunRepository(tx);
  }

  /** 건너뛴 차례. 같은 까닭으로 잇달아 건너뛰면 한 줄만 남기고 false */
  async skip(at: ScheduleRunPlace, reason: string, now: Date): Promise<boolean> {
    const last = await this.runs.last(at.scheduleId);
    if (last?.repeats(ScheduleRun.SKIPPED, reason, now)) return false;
    await this.runs.save(ScheduleRun.open(at, ScheduleRun.SKIPPED, reason, now));
    return true;
  }

  /** 스케줄이 맡긴 일의 결과 한 줄. 멈춰 둔 것이면 관리자에게 한 번 알린다 */
  async note(
    at: ScheduledTask,
    outcome: ScheduleRunOutcome,
    note: string,
    now: Date,
    locked = false,
  ): Promise<void> {
    await this.runs.save(ScheduleRun.open(at, outcome, note, now));
    if (outcome !== ScheduleRun.HELD) return;
    const name = await new ScheduleRepository(this.tx).titleOf(at.spaceId, at.scheduleId);
    const [what, body] = locked
      ? ['컴퓨터 화면이 잠겨 있어 기다려요', '잠금을 풀면 저절로 이어서 해요']
      : ['보내기 직전까지 해 두었어요', '그 컴퓨터의 Moida 앱에서 확인하고 보내 주세요'];
    await new Notices(this.tx).post({
      space_id: at.spaceId,
      kind: TaskNotices.SCHEDULE_HELD,
      severity: NoticeKind.IMMEDIATE,
      title: `${what}${name ? ` · ${name}` : ''}`.slice(0, 200),
      // 잠금 화면에 뜨므로 쓴 글은 싣지 않는다
      body,
      link: at.chatId === null ? '/admin/schedules' : `/admin/chats/${at.chatId}`,
      group_key: `schedule-held:${at.scheduleId}`,
      data: { scheduleId: at.scheduleId, taskId: at.taskId },
    });
  }
}
