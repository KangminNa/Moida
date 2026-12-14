import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Forbidden, SystemActor } from '../../platform';
import { ChatRequest } from '../chat/chat-request.policy';
import { TaskScore } from '../task/task-score.policy';
import { goldenTasks } from '../task.schema';
import { GOLDEN_TASK_KIND, type GoldenTaskRow, type TaskRow } from '../task.tables';
import { type GoldenRunRow, GoldenRuns } from './golden.policy';
import { GoldenListView, GoldenTaskView } from './golden.view';
import { GoldenKinds } from './golden-kind.policy';

/** 후보 고르기에 싣는 일 한 줄 + 그 회차에서 가장 많이 맡긴 역할(유형 짐작, 없으면 null) */
export type GoldenCandidateRow = Pick<TaskRow, 'id' | 'title' | 'instruction' | 'agent_id'> & {
  preset: string | null;
};

// 골든 과제 읽기 (Moda 2 S4a): 콘솔의 목록(과제 · 최근 묶음의 pass^k), 후보(최근 30일 내가 맡겨 한 번에 통과한 대화 회차),
// 서버 자신의 확인(그 주의 묶음 · 후보 고르기가 있는가)
@Injectable()
export class GoldenQuery extends BaseQuery {
  async list(actor: Actor): Promise<GoldenListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rows = await this.rows(goldenTasks, { space_id: spaceId }, { order: ['created_at'] });
    const batches = GoldenRuns.batches(await this.runs(spaceId));
    const latest = (id: string) => {
      for (const b of batches) {
        const g = b.goldens.find((x) => x.id === id);
        if (g) return { batch: b.batch, runs: g.runs, scored: g.scored, passed: g.passed };
      }
      return null;
    };
    // 유형별 성적 (P6): 과제가 하나라도 있는 유형마다 고른 수와 묶음마다 그 유형 과제만의 pass^k
    const kinds = GOLDEN_TASK_KIND.flatMap((kind) => {
      const ofKind = rows.filter((r) => r.kind === kind);
      if (ofKind.length === 0) return [];
      const ids = new Set(ofKind.map((r) => r.id));
      return [
        {
          kind,
          active: ofKind.filter((r) => r.status === 'active').length,
          batches: batches
            .filter((b) => b.goldens.some((g) => ids.has(g.id)))
            .map((b) => ({ batch: b.batch, at: b.at, passK: GoldenRuns.passK(b, ids) })),
        },
      ];
    });
    return new GoldenListView(
      rows.map((r) => new GoldenTaskView(r, latest(r.id))),
      batches.map((b) => ({
        batch: b.batch,
        at: b.at,
        passK: GoldenRuns.passK(b),
        goldens: b.goldens.length,
      })),
      kinds,
      GoldenRuns.K,
      GoldenKinds.ACTIVE_PER_KIND,
    );
  }

  /** 돌릴 과제: 고른 것, 유형마다 오래된 것부터 ACTIVE_PER_KIND개 (한도를 줄였어도 넘친 것은 돌리지 않는다) */
  async active(actor: Actor, spaceId: string): Promise<GoldenTaskRow[]> {
    GoldenQuery.assertSystemOrOwner(actor, spaceId);
    return this.sql<GoldenTaskRow[]>`
      SELECT * FROM (
        SELECT g.*, row_number() OVER (PARTITION BY g.kind ORDER BY g.created_at) AS nth
        FROM task.golden_tasks g WHERE g.space_id = ${spaceId} AND g.status = 'active'
      ) x WHERE x.nth <= ${GoldenKinds.ACTIVE_PER_KIND}
      ORDER BY x.kind, x.created_at`;
  }

  /**
   * 스킬의 골든 비교에 쓸 고른 과제 (Moda 2 S4c, SkillTrial): 다시 돌릴 에이전트의 역할이 그 스킬을 키우는 역할인 것.
   * 역할을 적지 않은 스킬이면 고른 과제 모두. 오래된 것부터 limit개
   */
  async forRoles(
    actor: Actor,
    spaceId: string,
    roles: readonly string[],
    limit: number,
  ): Promise<GoldenTaskRow[]> {
    GoldenQuery.assertSystemOrOwner(actor, spaceId);
    return this.sql<GoldenTaskRow[]>`
      SELECT g.* FROM task.golden_tasks g JOIN task.agents a ON a.id = g.agent_id
      WHERE g.space_id = ${spaceId} AND g.status = 'active' AND a.deleted_at IS NULL
        AND (${roles.length === 0}::boolean OR a.preset = ANY(${roles as string[]}::text[]))
      ORDER BY g.created_at LIMIT ${limit}`;
  }

  /**
   * 설정 견주기의 골든 비교에 쓸 고른 과제 (P7, ConfigTrials): 다시 돌릴 에이전트가 그 에이전트인 것.
   * agentId가 null(지시문 틀)이면 고른 과제 모두. 오래된 것부터 limit개
   */
  async forAgent(
    actor: Actor,
    spaceId: string,
    agentId: string | null,
    limit: number,
  ): Promise<GoldenTaskRow[]> {
    GoldenQuery.assertSystemOrOwner(actor, spaceId);
    return this.sql<GoldenTaskRow[]>`
      SELECT g.* FROM task.golden_tasks g JOIN task.agents a ON a.id = g.agent_id
      WHERE g.space_id = ${spaceId} AND g.status = 'active' AND a.deleted_at IS NULL
        AND (${agentId}::uuid IS NULL OR g.agent_id = ${agentId}::uuid)
      ORDER BY g.created_at LIMIT ${limit}`;
  }

  /** 견주기 하나(스킬 제안 · 설정 견주기)의 골든 비교로 돌린 일과 그 채점. batch는 두 쪽 묶음 이름의 앞부분 */
  trialRuns(actor: Actor, spaceId: string, batch: string): Promise<GoldenRunRow[]> {
    GoldenQuery.assertSystemOrOwner(actor, spaceId);
    return this.sql<GoldenRunRow[]>`
      SELECT t.request_id, t.status, r.status AS review_status, r.result AS review_result, t.created_at
      FROM task.tasks t
      LEFT JOIN task.tasks r ON r.space_id = t.space_id AND r.request_id = t.request_id || ${GoldenRuns.REVIEW}
      WHERE t.space_id = ${spaceId} AND t.request_id LIKE ${`${GoldenRuns.PREFIX}%:${batch}%`}
        AND t.request_id NOT LIKE ${`%${GoldenRuns.REVIEW}`}
      ORDER BY t.created_at`;
  }

  /** 하나 (채점 일을 만들 때) */
  async one(actor: Actor, spaceId: string, id: string): Promise<GoldenTaskRow | null> {
    GoldenQuery.assertSystemOrOwner(actor, spaceId);
    return this.row(goldenTasks, { space_id: spaceId, id });
  }

  /** 내리지 않은 과제 수 */
  async liveCount(actor: Actor, spaceId: string): Promise<number> {
    GoldenQuery.assertSystemOrOwner(actor, spaceId);
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM task.golden_tasks WHERE space_id = ${spaceId} AND status <> 'retired'`;
    return Number(row?.n ?? 0);
  }

  /**
   * 후보: 최근 CANDIDATE_DAYS일 끝난 대화 회차(관리자의 메시지, 서버가 다시 맡긴 회차는 빼고) 가운데 관리자가 돌려보내지 않았고
   * 아직 과제가 아닌 것 (최근 것부터)
   */
  async candidates(actor: Actor, spaceId: string, now: Date): Promise<GoldenCandidateRow[]> {
    GoldenQuery.assertSystemOrOwner(actor, spaceId);
    const since = new Date(now.getTime() - GoldenRuns.CANDIDATE_DAYS * 86_400_000);
    return this.sql<GoldenCandidateRow[]>`
      SELECT t.id, t.title, left(t.instruction, 600) AS instruction, t.agent_id,
        (SELECT a.preset FROM task.tasks s JOIN task.agents a ON a.id = s.agent_id
         WHERE s.parent_id = t.id AND a.preset IS NOT NULL
         GROUP BY a.preset ORDER BY count(*) DESC, a.preset LIMIT 1) AS preset
      FROM task.tasks t
      WHERE t.space_id = ${spaceId} AND t.status = 'done' AND t.finished_at >= ${since}
        AND t.agent_id IS NOT NULL AND t.parent_id IS NULL
        AND t.request_id LIKE ${`${ChatRequest.TURN_PREFIX}%`} AND t.request_id ~ ':[0-9]+$'
        AND coalesce(t.payload->'chat'->>'fix', '') <> 'true'
        AND ${TaskScore.sentBack(this.sql, 't.id')} = 0
        AND NOT EXISTS (SELECT 1 FROM task.golden_tasks g WHERE g.source_task_id = t.id)
      ORDER BY t.finished_at DESC LIMIT ${GoldenRuns.CANDIDATES_MAX}`;
  }

  /** 그 request_id의 일이 이미 있는가 (그 주의 묶음 · 후보 고르기) */
  async requested(actor: Actor, spaceId: string, prefix: string): Promise<boolean> {
    GoldenQuery.assertSystemOrOwner(actor, spaceId);
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM task.tasks
      WHERE space_id = ${spaceId} AND request_id LIKE ${`${prefix}%`}`;
    return Number(row?.n ?? 0) > 0;
  }

  /** 끝난 일 하나 (골든 일인지 · 대화 회차인지 본다) */
  async taskOf(
    actor: Actor,
    spaceId: string,
    taskId: string,
  ): Promise<Pick<TaskRow, 'request_id' | 'payload' | 'result' | 'parent_id'> | null> {
    GoldenQuery.assertSystemOrOwner(actor, spaceId);
    const [row] = await this.sql<
      Pick<TaskRow, 'request_id' | 'payload' | 'result' | 'parent_id'>[]
    >`
      SELECT request_id, payload, result, parent_id FROM task.tasks
      WHERE space_id = ${spaceId} AND id = ${taskId}`;
    return row ?? null;
  }

  /** 공간의 대표 (후보 고르기를 맡긴다). 없으면 null */
  async leadOf(actor: Actor, spaceId: string): Promise<string | null> {
    GoldenQuery.assertSystemOrOwner(actor, spaceId);
    const [row] = await this.sql<{ id: string }[]>`
      SELECT id FROM task.agents WHERE space_id = ${spaceId} AND lead AND deleted_at IS NULL`;
    return row?.id ?? null;
  }

  /** 채점하는 Moda (멈추지 않은, 2026-12-14 에이전트는 Moda 하나). 없으면 null */
  async reviewerOf(actor: Actor, spaceId: string): Promise<string | null> {
    GoldenQuery.assertSystemOrOwner(actor, spaceId);
    const [row] = await this.sql<{ id: string }[]>`
      SELECT id FROM task.agents WHERE space_id = ${spaceId} AND lead
        AND deleted_at IS NULL AND status = 'active'`;
    return row?.id ?? null;
  }

  /** 최근 돌린 일과 그 채점 (60일) */
  private runs(spaceId: string): Promise<GoldenRunRow[]> {
    return this.sql<GoldenRunRow[]>`
      SELECT t.request_id, t.status, r.status AS review_status, r.result AS review_result, t.created_at
      FROM task.tasks t
      LEFT JOIN task.tasks r ON r.space_id = t.space_id AND r.request_id = t.request_id || ${GoldenRuns.REVIEW}
      WHERE t.space_id = ${spaceId} AND t.request_id LIKE ${`${GoldenRuns.PREFIX}%`}
        AND t.request_id NOT LIKE ${`%${GoldenRuns.REVIEW}`}
        AND t.request_id NOT LIKE ${`${GoldenRuns.PREFIX}%:trial-%`}
        AND t.request_id NOT LIKE ${`${GoldenRuns.PREFIX}%:ctrial-%`}
        AND t.created_at >= now() - interval '60 days'
      ORDER BY t.created_at`;
  }

  private static assertSystemOrOwner(actor: Actor, spaceId: string): void {
    if (actor instanceof SystemActor) return;
    actor.assertOwner();
    if (actor.spaceId !== spaceId) throw new Forbidden('space');
  }
}
