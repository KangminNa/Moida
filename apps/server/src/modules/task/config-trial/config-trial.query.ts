import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { GoldenRuns } from '../golden/golden.policy';
import { PromptTemplates } from '../skill/prompt-templates';
import { SkillPilot } from '../skill/skill-pilot.policy';
import { TaskEngine } from '../task/task-engine.policy';
import type { AgentRow } from '../task.tables';
import { ConfigTrial } from './config-trial';
import { type ConfigTrialListRow, ConfigTrialListView, ConfigTrialView } from './config-trial.view';

// 설정 견주기 읽기 (설정 › 에이전트 › 견주기, 관리자만): 열린 것 모두와 최근에 정한 것, 견줄 수 있는 것(에이전트 · 지금 닿은
// 러너의 엔진 · 켜진 커넥터 · 지시문 틀의 콘솔 버전)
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
}
