import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Forbidden } from '../../platform';
import type { TaskRow } from '../task.tables';
import { type SkillReviewNote, SkillReviews } from './skill-review.policy';

/** 끝난 일의 에이전트 (역할 에이전트일 때만 점검을 본다) */
interface DoneWorker {
  agent_id: string;
  role: string;
}

// 역할의 성장 점검의 읽기 (2026-11-28, SkillReviews): 끝난 일이 역할 에이전트의 것인지, 지난 점검, 그 뒤로 끝낸 일의 수,
// 그 역할 에이전트의 일에 관리자가 남긴 수정 요청 메모. 에이전트(SystemActor)이 부른다. 공간 밖은 읽지 않는다
@Injectable()
export class SkillReviewQuery extends BaseQuery {
  /** 끝난 일을 맡은 역할 에이전트. 역할 에이전트가 아니거나 점검 일 자체면 null */
  async workerOf(actor: Actor, spaceId: string, taskId: string): Promise<DoneWorker | null> {
    SkillReviewQuery.assertSpace(actor, spaceId);
    const [row] = await this.sql<DoneWorker[]>`
      SELECT g.id AS agent_id, t.kind AS role FROM task.tasks t
      JOIN task.agents g ON g.id = t.agent_id
      WHERE t.space_id = ${spaceId} AND t.id = ${taskId} AND t.status = 'done'
        AND g.lead AND g.deleted_at IS NULL AND t.owner_id IS NULL
        AND (t.request_id IS NULL OR t.request_id NOT LIKE ${`${SkillReviews.PREFIX}%`})`;
    return row ?? null;
  }

  /** 그 역할의 가장 최근 점검 일 */
  async last(
    actor: Actor,
    spaceId: string,
    role: string,
  ): Promise<Pick<TaskRow, 'status' | 'created_at'> | null> {
    SkillReviewQuery.assertSpace(actor, spaceId);
    const [row] = await this.sql<Pick<TaskRow, 'status' | 'created_at'>[]>`
      SELECT status, created_at FROM task.tasks
      WHERE space_id = ${spaceId} AND request_id LIKE ${`${SkillReviews.prefixOf(spaceId, role)}%`}
      ORDER BY created_at DESC, id DESC LIMIT 1`;
    return row ?? null;
  }

  /** since 뒤로 그 에이전트가 끝낸 일의 수 (점검 일은 빼고) */
  async doneSince(actor: Actor, agentId: string, since: Date | null): Promise<number> {
    if (actor.spaceId !== null) throw new Forbidden('system');
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM task.tasks
      WHERE agent_id = ${agentId} AND status = 'done' AND owner_id IS NULL
        AND (request_id IS NULL OR request_id NOT LIKE ${`${SkillReviews.PREFIX}%`})
        AND (${since}::timestamptz IS NULL OR finished_at > ${since}::timestamptz)`;
    return Number(row?.n ?? 0);
  }

  /** 그 에이전트의 일에 관리자가 사람으로서 남긴 최근 수정 요청 메모 */
  async notes(actor: Actor, spaceId: string, agentId: string): Promise<SkillReviewNote[]> {
    SkillReviewQuery.assertSpace(actor, spaceId);
    return this.sql<SkillReviewNote[]>`
      SELECT a.note, t.title AS task_title, a.decided_at
      FROM task.approvals a JOIN task.tasks t ON t.id = a.task_id
      WHERE a.space_id = ${spaceId} AND t.agent_id = ${agentId}
        AND a.status = 'revision_requested' AND NOT a.agent_decided
        AND btrim(coalesce(a.note, '')) <> ''
      ORDER BY a.decided_at DESC, a.id DESC
      LIMIT ${SkillReviews.NOTES_MAX}`;
  }

  private static assertSpace(actor: Actor, spaceId: string): void {
    if (actor.spaceId !== null && actor.spaceId !== spaceId) throw new Forbidden('space');
  }
}
