import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, SystemActor } from '../../platform';
import { GoldenRuns } from '../golden/golden.policy';
import { PromptTemplates } from '../skill/prompt-templates';
import { SkillPilot } from '../skill/skill-pilot.policy';
import { TaskEngine } from '../task/task-engine.policy';
import type { AgentRow } from '../task.tables';
import { ConfigScout, type ScoutFacts } from './config-scout.policy';
import { ConfigTrial } from './config-trial';
import { ConfigTrials } from './config-trial.policy';
import { type ConfigTrialListRow, ConfigTrialListView, ConfigTrialView } from './config-trial.view';

// 설정 견주기 읽기 (설정 › 에이전트 › 견주기, 관리자만): 열린 것 모두와 최근에 정한 것, 견줄 수 있는 것(에이전트 · 지금 닿은
// 러너의 엔진 · 켜진 커넥터 · 지시문 틀의 콘솔 버전).
// 도구 설명 후보("<도구>@<버전>")는 mcp의 표라 여기서 읽지 않는다 (화면의 도구 설명 메뉴에서 버전을 본다).
// MCP 도구 목록(mcp ToolTextQuery.describe)은 toolTextOf로 이 작업이 도구 설명 견주기 쪽인지 묻는다
@Injectable()
export class ConfigTrialQuery extends BaseQuery {
  /** 정한 견주기는 최근 이만큼만 */
  private static readonly DECIDED_MAX = 20;

  async list(actor: Actor): Promise<ConfigTrialListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rows = await this.sql<ConfigTrialListRow[]>`
      WITH picked AS (
        (SELECT * FROM task.config_trials WHERE space_id = ${spaceId} AND decided_at IS NULL)
        UNION ALL
        (SELECT * FROM task.config_trials WHERE space_id = ${spaceId} AND decided_at IS NOT NULL
         ORDER BY decided_at DESC LIMIT ${ConfigTrialQuery.DECIDED_MAX})
      )
      SELECT c.*, a.name AS agent_name FROM picked c LEFT JOIN task.agents a ON a.id = c.agent_id
      ORDER BY (c.decided_at IS NULL) DESC, c.created_at DESC`;
    const agents = await this.sql<
      Pick<AgentRow, 'id' | 'name' | 'tool' | 'model' | 'external_tools'>[]
    >`
      SELECT id, name, tool, model, external_tools FROM task.agents
      WHERE space_id = ${spaceId} AND deleted_at IS NULL ORDER BY lead DESC, created_at`;
    const engines = await this.sql<{ engine: string }[]>`
      SELECT DISTINCT unnest(engines) AS engine FROM task.runners
      WHERE space_id = ${spaceId} AND accepting AND last_seen_at > ${TaskEngine.liveSince(new Date())}
      ORDER BY 1`;
    const connectors = await this.sql<{ name: string }[]>`
      SELECT name FROM task.external_tools WHERE space_id = ${spaceId} AND status = 'active' ORDER BY name`;
    const prompts = await this.sql<{ revision: number; note: string; active: boolean }[]>`
      SELECT r.revision, r.note, (r.revision = s.active_revision) IS TRUE AS active
      FROM task.skills s JOIN task.skill_revisions r ON r.skill_id = s.id
      WHERE s.space_id = ${spaceId} AND s.name = ${PromptTemplates.SKILL}
      ORDER BY r.revision DESC LIMIT 20`;
    return new ConfigTrialListView(
      rows.map((r) => new ConfigTrialView(r, r.agent_name)),
      {
        agents,
        engines: engines.map((e) => e.engine),
        connectors: connectors.map((c) => c.name),
        prompts,
      },
      { k: GoldenRuns.K, share: SkillPilot.SHARE, margin: ConfigTrial.MARGIN_DEFAULT },
    );
  }

  /**
   * MCP 도구 목록을 그릴 때: 이 작업(작업 토큰)이 도구 설명 견주기의 새 쪽 · 시범 몫이면 그 후보 (도구 · 콘솔 버전).
   * 작업 토큰이 아니거나 표시가 없으면 null. 도구 설명은 그 일에서만 후보 글로 보인다
   */
  async toolTextOf(actor: Actor): Promise<{ tool: string; revision: number } | null> {
    const taskId = actor.runTask();
    if (taskId === null || actor.spaceId === null) return null;
    const [row] = await this.sql<{ payload: Record<string, unknown> | null }[]>`
      SELECT payload FROM task.tasks WHERE id = ${taskId} AND space_id = ${actor.spaceId}`;
    const mark = row?.payload ? ConfigTrials.markOf(row.payload) : null;
    return mark?.kind === 'tool_text' ? ConfigTrials.toolText(mark.candidate) : null;
  }

  /**
   * 설정 견주기 제안 살피기 (ConfigScoutService, 서버 자신만): 새로 보인 CLI 버전 · 에이전트 · 열린 견주기 · 커넥터 ·
   * 앞 주의 살피기 일이 알린 것. CLI의 엔진은 견주기가 바꾼 runtime.tool이 먼저, 없으면 에이전트의 엔진
   */
  async scoutFacts(actor: Actor, spaceId: string, now: Date): Promise<ScoutFacts> {
    if (!(actor instanceof SystemActor)) actor.assertOwner();
    const cli = await this.sql<{ engine: string; version: string }[]>`
      WITH firsts AS (
        SELECT coalesce(t.payload #>> '{runtime,tool}', a.tool) AS engine, r.cli_version AS version,
               min(r.started_at) AS first_at
        FROM task.task_runs r JOIN task.tasks t ON t.id = r.task_id
        LEFT JOIN task.agents a ON a.id = r.agent_id
        WHERE r.space_id = ${spaceId} AND r.cli_version IS NOT NULL
        GROUP BY 1, 2
      )
      SELECT f.engine, f.version FROM firsts f
      WHERE f.engine IS NOT NULL AND f.first_at > ${ConfigScout.since(now)}
        AND EXISTS (SELECT 1 FROM firsts o WHERE o.engine = f.engine AND o.first_at < f.first_at)
      ORDER BY f.engine, f.first_at`;
    const agents = await this.sql<ScoutFacts['agents'][number][]>`
      SELECT id, name, tool, model, external_tools FROM task.agents
      WHERE space_id = ${spaceId} AND deleted_at IS NULL ORDER BY lead DESC, created_at`;
    const open = await this.sql<ScoutFacts['open'][number][]>`
      SELECT kind, agent_id, candidate FROM task.config_trials
      WHERE space_id = ${spaceId} AND decided_at IS NULL ORDER BY created_at`;
    const connectors = await this.sql<ScoutFacts['connectors'][number][]>`
      SELECT name, url FROM task.external_tools WHERE space_id = ${spaceId}`;
    const [last] = await this.sql<{ payload: Record<string, unknown> | null }[]>`
      SELECT payload FROM task.tasks
      WHERE space_id = ${spaceId} AND request_id LIKE ${`${ConfigScout.PREFIX}${spaceId}:%`}
      ORDER BY created_at DESC LIMIT 1`;
    return { cli, agents, open, connectors, seen: ConfigScout.seenOf(last?.payload) };
  }
}
