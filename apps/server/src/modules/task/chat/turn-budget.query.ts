import { Injectable } from '@nestjs/common';
import { Actor, AgentActor, BaseQuery } from '../../platform';
import { AiLogin } from '../ai/ai-login';
import { Task } from '../task/task';
import type { AgentRow, ChatRow, TaskRow } from '../task.tables';
import { ChatRequest } from './chat-request.policy';
import { TurnBudget, type TurnLimits, type TurnUsage } from './turn-budget.policy';

/** 일하는 중인 요청 하나: 대화 · 그 요청이 시작된 때 · 쓴 것 · 대표의 예산 */
export type OpenRequestRow = Pick<ChatRow, 'space_id'> & {
  chat_id: string;
  /** 요청의 첫 회차(관리자가 보낸 회차)를 만든 때 */
  since: Date;
  usage: TurnUsage;
  limits: TurnLimits;
};

/** 맡을 러너 없이 오래 기다리는 일 (대기열 정체) */
export type StuckRow = Pick<TaskRow, 'id' | 'space_id' | 'kind' | 'title'>;

// 요청 예산 읽기 (2026-12-08, TurnBudgetJob · split가 쓴다). 요청 = 관리자가 보낸 회차와 그 뒤 검토 루프가 연
// 고치는 회차들, 그 아래 일 전부. 끝까지 모드가 연 회차(fixBy run, 2026-12-11)는 새 요청이다 (끝까지 모드는 자기 예산이 따로).
// 쓴 것은 기록에서 센다: 토큰은 API 키로 돈 실행만(run_usage, 2026-12-31. 구독은 더 내는 돈이 없어 시간 · 실행 수와
// 구독 멈춤값이 지킨다), 실행 수는 task_runs,
// 시간은 첫 회차부터 지금까지에서 그 대화의 사람 승인을 기다린 시간을 뺀다 (approvals.created_at ~ decided_at)
@Injectable()
export class TurnBudgetQuery extends BaseQuery {
  /** 이만큼 맡을 러너 없이 대기열에 있으면 멈춘다 */
  static readonly STUCK_MINUTES = 10;

  /** 일하는 중인 요청 모두와 쓴 것 (서버 작업만) */
  async openRequests(actor: Actor, now: Date): Promise<readonly OpenRequestRow[]> {
    actor.assertOwnerOrSystem();
    return this.requests(null, now);
  }

  /** 대화 화면의 "예산 82%" (관리자): 일하는 중인 요청이 쓴 몫. 일하지 않으면 null */
  async percentOf(actor: Actor, chatId: string, now: Date): Promise<number | null> {
    actor.assertPerson();
    const [found] = await this.requests(chatId, now);
    return found ? TurnBudget.percent(found.usage, found.limits) : null;
  }

  /** 위임 전 확인 (작업 토큰): 지금 일하는 요청이 예산을 넘었으면 거절. 대화의 일이 아니면 지나간다 */
  async assertLeft(actor: Actor, now: Date): Promise<void> {
    const found = await this.ofTask(actor, now);
    if (found) TurnBudget.assertLeft(found.usage, found.limits);
  }

  /** 지금 일하는 요청이 쓴 것. 대화의 일이 아니면 null */
  private async ofTask(actor: Actor, now: Date): Promise<OpenRequestRow | null> {
    const agent = AgentActor.require(actor);
    const [chat] = await this.sql<{ chat_id: string }[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, request_id FROM task.tasks
        WHERE space_id = ${agent.spaceId} AND id = ${agent.taskId}
        UNION ALL
        SELECT t.id, t.parent_id, t.request_id FROM task.tasks t JOIN up ON t.id = up.parent_id
      )
      SELECT split_part(request_id, ':', 2) AS chat_id FROM up
      WHERE parent_id IS NULL AND request_id LIKE ${`${ChatRequest.TURN_PREFIX}%`}`;
    if (!chat) return null;
    const [found] = await this.requests(chat.chat_id, now);
    return found ?? null;
  }

  /** 일하는 중인 요청들 (chatId면 그 대화만): 첫 회차의 때를 찾고 쓴 것을 센다 */
  private async requests(chatId: string | null, now: Date): Promise<OpenRequestRow[]> {
    const heads = await this.sql<
      (Pick<ChatRow, 'space_id'> &
        Pick<AgentRow, 'turn_minutes' | 'turn_tokens' | 'turn_runs'> & {
          chat_id: string;
          since: Date | null;
        })[]
    >`
      SELECT c.id AS chat_id, c.space_id, a.turn_minutes, a.turn_tokens, a.turn_runs,
        (SELECT max(h.created_at) FROM task.tasks h
          WHERE h.space_id = c.space_id
            AND h.request_id ~>=~ ('chat:' || c.id || ':') AND h.request_id ~<~ ('chat:' || c.id || ';')
            AND h.request_id ~ ('^chat:' || c.id || ':[0-9]+$')
            AND h.created_at <= t.created_at
            AND coalesce(h.payload->'chat'->>'fix', 'false') <> 'true') AS since
      FROM task.chats c
      JOIN task.agents a ON a.id = c.agent_id
      JOIN task.tasks t ON t.space_id = c.space_id
        AND t.request_id = ${ChatRequest.TURN_PREFIX} || c.id || ':' || c.turns
      WHERE c.deleted_at IS NULL
        AND (${chatId}::uuid IS NULL OR c.id = ${chatId}::uuid)
        AND t.status IN (${Task.QUEUED}, ${Task.RUNNING}, ${Task.WAITING})`;
    const out: OpenRequestRow[] = [];
    for (const h of heads) {
      const since = h.since ?? now;
      out.push({
        space_id: h.space_id,
        chat_id: h.chat_id,
        since,
        usage: await this.usage(h.space_id, h.chat_id, since, now),
        limits: TurnBudget.of(h),
      });
    }
    return out;
  }

  /**
   * 맡을 러너가 없는 대화의 일: STUCK_MINUTES 넘게 대기열에 있고, 그 공간에 그 일을 받을 수 있는 살아 있는 러너
   * (받는 중 · STUCK_MINUTES 안에 연락)가 없다. 코드 · 만들기 일은 칸(sandbox), 브라우저 일은 브라우저가 있는 러너여야 한다.
   * 컴퓨터에서 하는 일(runs_on)은 앱이 켜질 때까지 기다리는 것이 규칙이라 보지 않는다
   */
  async stuck(actor: Actor, now: Date): Promise<readonly StuckRow[]> {
    actor.assertOwnerOrSystem();
    const before = new Date(now.getTime() - TurnBudgetQuery.STUCK_MINUTES * 60_000);
    // 대화의 일(맨 위가 회차)만 본다: 러너에 묶인 에이전트 · 스케줄의 일은 러너가 돌아올 때까지 기다리는 것이 규칙이다
    return this.sql<StuckRow[]>`
      WITH RECURSIVE cand AS (
        SELECT t.id, t.space_id, t.kind, t.title FROM task.tasks t
        WHERE t.status = ${Task.QUEUED} AND t.created_at <= ${before} AND t.runs_on IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM task.runners r
            WHERE r.space_id = t.space_id AND r.hub_id IS NULL AND r.accepting AND r.last_seen_at >= ${before}
              AND (t.kind NOT IN ('code', 'make') OR r.sandbox)
              AND (t.kind <> 'browse' OR r.browser))
        ORDER BY t.created_at LIMIT 50
      ), up AS (
        SELECT c.id AS start, t.parent_id, t.request_id FROM cand c JOIN task.tasks t ON t.id = c.id
        UNION ALL
        SELECT up.start, p.parent_id, p.request_id FROM task.tasks p JOIN up ON p.id = up.parent_id
      )
      SELECT c.id, c.space_id, c.kind, c.title FROM cand c
      WHERE EXISTS (SELECT 1 FROM up WHERE up.start = c.id AND up.parent_id IS NULL
        AND up.request_id LIKE ${`${ChatRequest.TURN_PREFIX}%`})`;
  }

  /** 요청 하나가 쓴 것: 그 대화에서 since 뒤에 만든 회차 · 검토 작업과 그 아래 전부 */
  private async usage(spaceId: string, chatId: string, since: Date, now: Date): Promise<TurnUsage> {
    const [row] = await this.sql<{ tokens: number; runs: number; waited: number }[]>`
      WITH RECURSIVE tree AS (
        SELECT id FROM task.tasks
        WHERE space_id = ${spaceId} AND request_id LIKE ${`${ChatRequest.TURN_PREFIX}${chatId}:%`}
          AND created_at >= ${since}
        UNION ALL
        SELECT t.id FROM task.tasks t JOIN tree ON t.parent_id = tree.id
      )
      SELECT
        (SELECT coalesce(sum(u.input_tokens + u.cache_write_tokens + u.output_tokens), 0)
          FROM task.run_usage u
          WHERE u.task_id IN (SELECT id FROM tree) AND u.method = ${AiLogin.API_KEY})::float8 AS tokens,
        (SELECT count(*)::int FROM task.task_runs r WHERE r.task_id IN (SELECT id FROM tree)) AS runs,
        (SELECT coalesce(sum(extract(epoch FROM (coalesce(p.decided_at, ${now}) - p.created_at))), 0)
          FROM task.approvals p
          WHERE p.space_id = ${spaceId} AND p.chat_id = ${chatId} AND p.created_at >= ${since})::float8
        -- 후보가 다 끝난 뒤 사람이 고르기까지 (O4b)
        + (SELECT coalesce(sum(extract(epoch FROM (${now} - k.ended))), 0) FROM task.tasks w
          CROSS JOIN LATERAL (SELECT max(x.finished_at) AS ended, bool_or(x.finished_at IS NULL) AS open
            FROM task.tasks x WHERE x.parent_id = w.id) k
          WHERE w.id IN (SELECT id FROM tree) AND w.wait_reason = 'pick' AND NOT k.open)::float8
          AS waited`;
    const elapsed = (now.getTime() - since.getTime()) / 1000 - (row?.waited ?? 0);
    return {
      minutes: Math.max(0, elapsed / 60),
      tokens: Number(row?.tokens ?? 0),
      runs: row?.runs ?? 0,
    };
  }
}
