import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, HubDevices } from '../../platform';
import { ChatRequest } from '../chat/chat-request.policy';
import { Task } from '../task/task';
import { schedules } from '../task.schema';
import type { ScheduleRow } from '../task.tables';
import type { ListSchedulesInput } from './schedule.input';
import { ScheduleListView } from './schedule.view';
import { type ScheduleOfAppLine, SchedulesOfAppView } from './schedule-app.view';
import { ScheduleRequest } from './schedule-request.policy';

// 스케줄 읽기. 주인만 (지시에 비공개 일이 적혀 있을 수 있다).
@Injectable()
export class ScheduleQuery extends BaseQuery {
  private static readonly APP_RUNS = 5;

  constructor(
    db: Database,
    private readonly hubDevices: HubDevices,
  ) {
    super(db);
  }

  /** 켜진 스케줄 가운데 가장 이른 다음 시각. 없으면 null (ScheduleJob의 다음 마감) */
  async nextRun(actor: Actor): Promise<Date | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<Pick<ScheduleRow, 'next_run_at'>[]>`
      SELECT min(next_run_at) AS next_run_at FROM task.schedules WHERE enabled`;
    return row?.next_run_at ?? null;
  }

  /** Moida 앱의 자동화 화면 (8r장): 그 컴퓨터에서 하는 스케줄과 지금 도는 일 · 지난 실행. 관리자의 앱에서만 보인다 */
  async ofApp(actor: Actor): Promise<SchedulesOfAppView> {
    actor.assertCan(Actor.HUB);
    const hubId = await this.hubDevices.hubOf(actor);
    if (hubId === null || actor.ownerId !== null) return new SchedulesOfAppView([]);
    return new SchedulesOfAppView(
      await this.sql<ScheduleOfAppLine[]>`
        SELECT s.*, now.status AS doing, past.runs FROM task.schedules s
        LEFT JOIN task.chats c ON c.id = s.chat_id
        LEFT JOIN LATERAL (
          SELECT t.status FROM task.tasks t
          WHERE t.space_id = s.space_id
            AND t.request_id = ${ChatRequest.TURN_PREFIX} || c.id || ':' || c.turns
            AND t.payload->'chat'->>'requestId' LIKE ${ScheduleRequest.PREFIX} || s.id || ':%'
            AND t.status = ANY(${[Task.QUEUED, Task.RUNNING, Task.WAITING]}::text[])
          LIMIT 1
        ) now ON true
        LEFT JOIN LATERAL (
          SELECT jsonb_agg(jsonb_build_object('slot', r.slot, 'outcome', r.outcome, 'note', r.note)
                           ORDER BY r.slot DESC) AS runs
          FROM (
            SELECT DISTINCT ON (slot) slot, outcome, note FROM task.schedule_runs
            WHERE schedule_id = s.id ORDER BY slot DESC, id DESC LIMIT ${ScheduleQuery.APP_RUNS}
          ) r
        ) past ON true
        WHERE s.space_id = ${actor.requireSpace()} AND s.target_hub_id = ${hubId}
        ORDER BY s.created_at, s.id`,
    );
  }

  /** 공간의 스케줄 (만든 순서). agentId가 있으면 그 에이전트가 담당인 것만 */
  async list(actor: Actor, req: ListSchedulesInput): Promise<ScheduleListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return new ScheduleListView(
      await this.rows(
        schedules,
        req.agentId === null ? { space_id: spaceId } : { space_id: spaceId, agent_id: req.agentId },
        { order: ['id'] },
      ),
    );
  }
}
