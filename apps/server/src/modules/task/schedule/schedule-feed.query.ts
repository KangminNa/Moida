import { Injectable } from '@nestjs/common';
import { Actor, AgentActor, BaseQuery, type CalendarFeed, Forbidden } from '../../platform';
import type { ProjectRunRow, ScheduleRow } from '../task.tables';
import { Schedule } from './schedule';
import { SchedulePolicy } from './schedule.policy';

// 캘린더에 싣는 task의 시각 (2026-12-11 캘린더 C1, platform CalendarFeeds): 켜진 정한 시각 자동화(매일 · 한 번)의
// 다음 실행과 도는 끝까지 모드의 시간 끝. N시간 · N분마다는 하루에 여러 번이라 싣지 않는다 (캘린더가 가득 찬다)
@Injectable()
export class ScheduleFeedQuery extends BaseQuery {
  /** 자동화 하나에서 펼치는 시각 */
  private static readonly PER_SCHEDULE = 70;

  /** 주인 · 서버 자신, 그 공간의 에이전트 (calendar의 MCP calendar 도구, C3) */
  async feeds(actor: Actor, spaceId: string, from: Date, to: Date): Promise<CalendarFeed[]> {
    if (actor instanceof AgentActor) {
      if (actor.spaceId !== spaceId) throw new Forbidden(Actor.AGENT);
    } else actor.assertOwnerOrSystem();
    const rows = await this.sql<ScheduleRow[]>`
      SELECT * FROM task.schedules
      WHERE space_id = ${spaceId} AND enabled AND trigger = ${Schedule.TIME}
        AND mode IN (${Schedule.DAILY}, ${Schedule.ONCE})`;
    const found: CalendarFeed[] = [];
    for (const row of rows) {
      const next =
        row.mode === Schedule.ONCE
          ? (after: Date) => (row.run_at && row.run_at > after ? row.run_at : to)
          : (after: Date) =>
              SchedulePolicy.nextDaily(row.at_minute ?? 0, row.weekdays, row.time_zone, after);
      for (const at of SchedulePolicy.occurrences(next, from, to, ScheduleFeedQuery.PER_SCHEDULE))
        found.push({ source: 'schedule', title: row.title, at, link: '/admin/schedules' });
    }
    const runs = await this.sql<
      (Pick<ProjectRunRow, 'project_id' | 'goal' | 'started_at'> & {
        hours: number;
      })[]
    >`
      SELECT project_id, goal, started_at, (budget->>'hours')::int AS hours FROM task.project_runs
      WHERE space_id = ${spaceId} AND status IN ('running', 'waiting_human')`;
    for (const run of runs) {
      const at = new Date(run.started_at.getTime() + run.hours * 3_600_000);
      if (at >= from && at < to)
        found.push({
          source: 'project_run',
          title: `끝까지 모드 시간 끝: ${run.goal.slice(0, 60)}`,
          at,
          link: `/admin/projects/${run.project_id}`,
        });
    }
    return found.sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  /** 아침 알림의 지금 상태: 기다리는 승인 수 · 도는 끝까지 모드 수 (0이면 싣지 않는다) */
  async brief(actor: Actor, spaceId: string): Promise<string[]> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<{ approvals: number; runs: number }[]>`
      SELECT
        (SELECT count(*)::int FROM task.approvals
         WHERE space_id = ${spaceId} AND status = 'pending' AND decided_at IS NULL) AS approvals,
        (SELECT count(*)::int FROM task.project_runs
         WHERE space_id = ${spaceId} AND status IN ('running', 'waiting_human')) AS runs`;
    const lines: string[] = [];
    if (row?.approvals) lines.push(`승인 기다림 ${row.approvals}개`);
    if (row?.runs) lines.push(`끝까지 모드 ${row.runs}개 도는 중`);
    return lines;
  }

  /** 켜진 정한 시각 자동화 · 도는 끝까지 모드가 있는 공간들 */
  async spaces(actor: Actor): Promise<string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<{ space_id: string }[]>`
      SELECT space_id FROM task.schedules WHERE enabled AND trigger = ${Schedule.TIME}
      UNION SELECT space_id FROM task.project_runs WHERE status IN ('running', 'waiting_human')`;
    return rows.map((r) => r.space_id);
  }
}
