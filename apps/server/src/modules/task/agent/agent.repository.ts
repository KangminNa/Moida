import { NotFound, TableRepository } from '../../platform';
import type { TeamStatRow } from '../task/job.view';
import { Task } from '../task/task';
import { TaskScore } from '../task/task-score.policy';
import { TaskStates } from '../task/task-states.policy';
import { TeamRoster } from '../task/team-roster';
import { agentRevisions, agents } from '../task.schema';
import type { AgentRow } from '../task.tables';
import { PlanUsage } from '../usage/plan-usage';
import { PlanUsageRepository } from '../usage/plan-usage.repository';
import type { AgentScoreRow } from '../usage/usage.view';
import { Agent } from './agent';
import { AgentUsage } from './agent-usage';

// task.agents ↔ Agent. 불러오기와 저장은 기반이 하고, 여기에는 조직도와 사용량 SQL만 있다.
export class AgentRepository extends TableRepository<AgentRow, Agent> {
  protected readonly table = agents;
  protected readonly noun = '에이전트';

  protected toEntity(row: AgentRow): Agent {
    return Agent.restore(row);
  }

  /** 하나 (새 일 · 스케줄 · 결재 · 고치기의 대상). 삭제한 에이전트는 없는 것과 같다 (404). 복원은 lockAll로 찾는다 */
  override async load(spaceId: string, id: string): Promise<Agent> {
    return AgentRepository.alive(await super.load(spaceId, id));
  }

  override async lock(spaceId: string, id: string): Promise<Agent> {
    return AgentRepository.alive(await super.lock(spaceId, id));
  }

  /**
   * 팀원 정보 (D1, 2026-11-17): 공간의 에이전트(usage)에 에이전트마다 쥔 일(대기 · 실행 · 기다림), 최근 기간의 끝냄 · 실패 ·
   * 결재에서 고쳐 달라 · 반려된 수, 허락받았고 켜진 커넥터를 붙인다. 일을 빌려 줄 때 한 번 읽는다
   */
  /** live: 지금 고를 수 있는 엔진 (runners.engines, 2026-11-28). 에이전트마다 엔진 줄에 합친다 (TeamRoster.withLive) */
  async roster(
    spaceId: string,
    usage: readonly AgentUsage[],
    now: Date,
    live: readonly string[] = [],
  ): Promise<TeamRoster> {
    const since = TeamRoster.since(now);
    const scoreSince = TaskScore.since(now);
    const stats = await this.sql<Omit<TeamStatRow, 'scorecard'>[]>`
      WITH work AS (
        SELECT agent_id,
          count(*) FILTER (WHERE status = ANY(${[...TaskStates.OPEN]}::text[]))::int AS open,
          count(*) FILTER (WHERE status = 'done' AND finished_at >= ${since})::int AS done,
          count(*) FILTER (WHERE status = 'failed' AND finished_at >= ${since})::int AS failed
        FROM task.tasks
        WHERE space_id = ${spaceId} AND agent_id IS NOT NULL
          AND (status = ANY(${[...TaskStates.OPEN]}::text[]) OR finished_at >= ${since})
        GROUP BY agent_id
      ), sent_back AS (
        SELECT agent_id, count(*)::int AS revised FROM task.approvals p
        WHERE space_id = ${spaceId} AND ${TaskScore.sentBackWhere(this.sql, 'p')}
          AND decided_at >= ${since} AND agent_id IS NOT NULL
        GROUP BY agent_id
      )
      SELECT a.id AS agent_id, coalesce(w.open, 0) AS open, coalesce(w.done, 0) AS done,
        coalesce(w.failed, 0) AS failed, coalesce(b.revised, 0) AS revised,
        ARRAY(SELECT e.name FROM task.external_tools e
              WHERE e.space_id = a.space_id AND e.status = 'active' AND e.catalog_pending IS NULL AND e.name = ANY(a.external_tools)
              ORDER BY e.name) AS connectors,
        -- 엔진마다 최근 30일 (2026-11-28, 대표가 엔진을 고른다): 고른 엔진(payload.runtime.tool) · 없으면 에이전트의 도구
        coalesce((SELECT json_agg(json_build_object('engine', x.engine, 'done', x.done, 'failed', x.failed,
            'revised', x.revised, 'passed', x.passed, 'tokens_per_done', x.tokens, 'minutes_per_done', x.minutes) ORDER BY x.engine)
          FROM (SELECT coalesce(t.payload->'runtime'->>'tool', a.tool) AS engine,
              count(*) FILTER (WHERE t.status = 'done')::int AS done,
              count(*) FILTER (WHERE t.status = 'failed')::int AS failed,
              sum(${TaskScore.sentBack(this.sql, 't.id')})::int AS revised,
              count(*) FILTER (WHERE t.status = 'done' AND ${TaskScore.sentBack(this.sql, 't.id')} = 0)::int AS passed,
              (sum(k.tokens) FILTER (WHERE t.status = 'done') / nullif(count(*) FILTER (WHERE t.status = 'done'), 0))::int AS tokens,
              round(avg(extract(epoch FROM t.finished_at - t.created_at) / 60) FILTER (WHERE t.status = 'done'))::int AS minutes
            FROM task.tasks t
            CROSS JOIN LATERAL (SELECT coalesce(sum(ev.tokens), 0) AS tokens FROM task.task_events ev WHERE ev.task_id = t.id) k
            WHERE t.agent_id = a.id AND t.status IN ('done', 'failed') AND t.finished_at >= ${scoreSince}
              AND ${TaskScore.real(this.sql, 't')}
            GROUP BY 1) x), '[]'::json) AS engines
      FROM task.agents a
      LEFT JOIN work w ON w.agent_id = a.id
      LEFT JOIN sent_back b ON b.agent_id = a.id
      WHERE a.space_id = ${spaceId} AND a.deleted_at IS NULL`;
    const scores = new Map((await this.scores(spaceId, now)).map((s) => [s.agent_id, s]));
    return new TeamRoster(
      usage.map((u) => u.agent),
      stats.map((stat) => ({
        ...stat,
        engines: TeamRoster.withLive(stat.engines, live),
        scorecard: AgentRepository.cardOf(scores.get(stat.agent_id)),
      })),
    );
  }

  /** 성적표 한 줄 → 팀원 정보의 칸 (끝낸 일 수는 팀원 줄의 최근 7일 수와 겹쳐 뺀다) */
  private static cardOf(row: AgentScoreRow | undefined): TeamStatRow['scorecard'] {
    if (!row) return null;
    const { judged, first_pass, avg_fixes, decided, sent_back, finished, passed, pass_rate } = row;
    const { tokens_per_done } = row;
    return {
      judged,
      first_pass,
      avg_fixes,
      decided,
      sent_back,
      finished,
      passed,
      pass_rate,
      tokens_per_done,
    };
  }

  /**
   * 성적표 (2026-11-20 평가가 남는 팀, 최근 TaskScore.DAYS일): 주 지표인 한 번에 통과(끝난 일 가운데 관리자가 돌려보내지 않은 것,
   * TaskScore, Moida 2 S4a)와 판정(task.verdicts)의 첫 판정 · 통과 · 고칠 것 ·
   * 대상 수, 관리자가 정한 결재(검수자가 정한 것 · 결과 카드 · 로그인했어요는 빼고)와 그중 수정 요청 · 반려,
   * 끝난 일의 토큰 ÷ 끝낸 일. 팀원 줄(roster)과 팀 화면(UsageQuery)이 함께 읽는다
   */
  async scores(spaceId: string, now: Date): Promise<readonly AgentScoreRow[]> {
    const since = TaskScore.since(now);
    const skipped = [...TaskScore.SKIP];
    const rows = await this.sql<Omit<AgentScoreRow, 'pass_rate'>[]>`
      WITH judged AS (
        SELECT agent_id,
          count(*) FILTER (WHERE round = 1)::int AS judged,
          count(*) FILTER (WHERE round = 1 AND verdict = 'pass')::int AS first_pass,
          round(count(*) FILTER (WHERE verdict = 'fix')::numeric / count(DISTINCT target), 2)::float8
            AS avg_fixes
        FROM task.verdicts
        WHERE space_id = ${spaceId} AND created_at >= ${since}
        GROUP BY agent_id
      ), decided AS (
        SELECT agent_id, count(*)::int AS decided,
          count(*) FILTER (WHERE status IN ('revision_requested', 'rejected'))::int AS sent_back
        FROM task.approvals
        WHERE space_id = ${spaceId} AND decided_at >= ${since} AND agent_id IS NOT NULL
          AND NOT agent_decided AND status IN ('approved', 'revision_requested', 'rejected')
          AND action <> ALL(${skipped}::text[])
        GROUP BY agent_id
      ), spent AS (
        SELECT t.agent_id, count(*) FILTER (WHERE t.status = 'done')::int AS done,
          count(*) FILTER (WHERE t.status IN ('done', 'failed'))::int AS finished,
          count(*) FILTER (WHERE t.status = 'done' AND ${TaskScore.sentBack(this.sql, 't.id')} = 0)::int AS passed,
          coalesce(sum(e.tokens), 0)::float8 AS tokens
        FROM task.tasks t
        LEFT JOIN LATERAL (
          SELECT sum(tokens) AS tokens FROM task.task_events WHERE task_id = t.id AND tokens > 0
        ) e ON true
        WHERE t.space_id = ${spaceId} AND t.agent_id IS NOT NULL AND t.finished_at >= ${since}
          AND ${TaskScore.real(this.sql, 't')}
        GROUP BY t.agent_id
      )
      SELECT a.id AS agent_id,
        coalesce(j.judged, 0) AS judged, coalesce(j.first_pass, 0) AS first_pass,
        j.avg_fixes,
        coalesce(d.decided, 0) AS decided, coalesce(d.sent_back, 0) AS sent_back,
        coalesce(s.done, 0) AS done,
        coalesce(s.finished, 0) AS finished, coalesce(s.passed, 0) AS passed,
        CASE WHEN coalesce(s.done, 0) > 0 THEN round(s.tokens / s.done)::int END AS tokens_per_done
      FROM task.agents a
      LEFT JOIN judged j ON j.agent_id = a.id
      LEFT JOIN decided d ON d.agent_id = a.id
      LEFT JOIN spent s ON s.agent_id = a.id
      WHERE a.space_id = ${spaceId} AND a.deleted_at IS NULL
      ORDER BY a.id`;
    return rows.map((r) => ({
      ...r,
      pass_rate: TaskScore.rate({
        done: r.done,
        failed: r.finished - r.done,
        first_pass: r.passed,
      }),
    }));
  }

  /** 공간의 대표 (O-2). 아직 없으면 null */
  async findLead(spaceId: string): Promise<Agent | null> {
    return this.findOne({ space_id: spaceId, lead: true, deleted_at: null });
  }

  /**
   * 대표를 만들기 전에: 공간마다 advisory 잠금을 걸고 다시 찾는다 (처음 여는 대화 둘이 대표를 하나씩 만들지 않게.
   * 부분 유일 색인 agents_one_lead가 마지막 방어). 줄이 없을 수 있어 행 대신 advisory 잠금
   */
  async lockLeadSlot(spaceId: string): Promise<Agent | null> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.agent-lead:${spaceId}`}, 0))`;
    return this.findLead(spaceId);
  }

  /** 공간의 살아 있는 역할 에이전트 (2026-11-28, AgentRoster가 갖춘다) */
  async presets(spaceId: string): Promise<readonly Agent[]> {
    const live = await this.find({ space_id: spaceId, deleted_at: null }, { order: ['id'] });
    return live.filter((a) => a.preset !== null);
  }

  /** 공간에 켠 MCP의 이름 (이름 순). 허락을 받은 적 없는 역할 에이전트에게 준다 (AgentRoster) */
  async activeTools(spaceId: string): Promise<readonly string[]> {
    const rows = await this.sql<{ name: string }[]>`
      SELECT name FROM task.external_tools
      WHERE space_id = ${spaceId} AND status = 'active' ORDER BY name`;
    return rows.map((r) => r.name);
  }

  /**
   * MCP 허락을 한 번도 받은 적 없는 역할 에이전트 (어느 설정 판에도 MCP가 없다). MCP를 붙인 뒤에 생긴 에이전트다:
   * 붙일 때 있던 에이전트는 모두 받고, 관리자가 뺐으면 판에 남는다 (2026-12-14)
   */
  async neverPlugged(spaceId: string): Promise<ReadonlySet<string>> {
    const rows = await this.sql<{ id: string }[]>`
      SELECT a.id FROM task.agents a
      WHERE a.space_id = ${spaceId} AND a.deleted_at IS NULL AND NOT a.lead AND a.preset IS NOT NULL
        AND cardinality(a.external_tools) = 0
        AND NOT EXISTS (SELECT 1 FROM task.agent_revisions r WHERE r.agent_id = a.id
          AND jsonb_typeof(r.settings->'external_tools') = 'array'
          AND r.settings->'external_tools' <> '[]'::jsonb)`;
    return new Set(rows.map((r) => r.id));
  }

  /** 대표가 있는 공간들 (서버를 켤 때 공간마다 역할 에이전트를 갖춘다) */
  async leadSpaces(): Promise<readonly string[]> {
    const rows = await this.sql<{ space_id: string }[]>`
      SELECT space_id FROM task.agents WHERE lead AND deleted_at IS NULL`;
    return rows.map((r) => r.space_id);
  }

  private static alive(agent: Agent): Agent {
    if (agent.deleted) throw new NotFound('에이전트를 찾을 수 없어요');
    return agent;
  }

  /** 바뀐 설정의 판을 남긴다 (추가만) */
  protected override async saveParts(agent: Agent): Promise<void> {
    const revision = agent.addedRevision;
    if (revision) await this.insertRows(agentRevisions, revision);
  }

  /** 공간의 모든 에이전트 (만든 순서). 잠그지 않는다: 위임할 때 바로 아래 팀을 찾는다 */
  async all(spaceId: string): Promise<readonly Agent[]> {
    return this.find({ space_id: spaceId }, { order: ['id'] });
  }

  /**
   * 공간의 모든 에이전트를 만든 순서대로 잠근다. 조직도를 바꿀 때: 둘이 동시에 서로에게 보고하게 바꾸면
   * 각자 본 조직도에는 순환이 없어 둘 다 통과하므로, 조직도 전체를 같은 순서로 잠가 한 번에 하나만 바꾼다.
   */
  async lockAll(spaceId: string): Promise<readonly Agent[]> {
    return this.find({ space_id: spaceId }, { order: ['id'], lock: true });
  }

  /**
   * 공간의 모든 에이전트와 지금 사용량. 만든 순서대로. 잠그지 않는다.
   * 일을 빌릴 때와 홈의 사용량이 같은 값을 보게 한 곳에서 읽는다.
   */
  async usage(spaceId: string, now: Date): Promise<readonly AgentUsage[]> {
    const plan = await new PlanUsageRepository(this.sql).list(spaceId);
    // API 키로 도는 엔진은 구독 사용률로 쉬지 않는다 (2026-12-01): 토큰 한도만 본다
    const keyed = await this.sql<{ tool: string }[]>`
      SELECT tool FROM task.ai_logins WHERE space_id = ${spaceId} AND method = 'api_key'`;
    const apiKeyTools = new Set(keyed.map((k) => k.tool));
    const rows = await this.sql<(AgentRow & { five_hour_tokens: number; month_tokens: number })[]>`
      SELECT a.*,
        coalesce(u.five_hour, 0)::bigint AS five_hour_tokens,
        coalesce(u.month, 0)::bigint AS month_tokens
      FROM task.agents a
      LEFT JOIN LATERAL (
        SELECT
          sum(e.tokens) FILTER (WHERE e.at > ${now}::timestamptz - interval '5 hours') AS five_hour,
          sum(e.tokens) FILTER (WHERE e.at >= date_trunc('month', ${now}::timestamptz)) AS month
        FROM task.task_events e JOIN task.tasks t ON t.id = e.task_id
        WHERE t.agent_id = a.id AND e.tokens > 0
          AND e.at >= least(
            ${now}::timestamptz - interval '5 hours',
            date_trunc('month', ${now}::timestamptz)
          )
      ) u ON true
      WHERE a.space_id = ${spaceId} AND a.deleted_at IS NULL
      ORDER BY a.id`;
    return rows.map((row) => {
      const agent = this.toEntity(row);
      return new AgentUsage(
        agent,
        row.five_hour_tokens,
        row.month_tokens,
        apiKeyTools.has(agent.tool) ? null : PlanUsage.highest(plan, agent.tool, now),
      );
    });
  }

  /** 이번 달에 쓴 토큰. 원본은 실행 기록이다 */
  async usedThisMonth(agentId: string, now: Date): Promise<number> {
    const [row] = await this.sql<{ used: number }[]>`
      SELECT coalesce(sum(e.tokens), 0)::bigint AS used
      FROM task.task_events e JOIN task.tasks t ON t.id = e.task_id
      WHERE t.agent_id = ${agentId} AND e.tokens > 0
        AND e.at >= date_trunc('month', ${now}::timestamptz)`;
    return row?.used ?? 0;
  }

  /** 에이전트마다 지금 쥔 일(대기 · 실행)의 수 (D3, 담당을 비운 위임에서 덜 바쁜 에이전트를 고른다) */
  async loads(spaceId: string): Promise<ReadonlyMap<string, number>> {
    const rows = await this.sql<{ agent_id: string; n: number }[]>`
      SELECT agent_id, count(*)::int AS n FROM task.tasks
      WHERE space_id = ${spaceId} AND agent_id IS NOT NULL AND status IN ('queued', 'running')
      GROUP BY agent_id`;
    return new Map(rows.map((r) => [r.agent_id, r.n]));
  }
}
