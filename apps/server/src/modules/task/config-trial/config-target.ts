import { NotFound, RuleViolation, type Sql, type ToolTextTrials } from '../../platform';
import type { Agent } from '../agent/agent';
import { UpdateAgentInput } from '../agent/agent.input';
import { AgentRepository } from '../agent/agent.repository';
import { AgentEdit } from '../agent/agent-edit';
import { AgentRuntime } from '../agent/agent-runtime.policy';
import { Engines } from '../ai/engines';
import { ExternalToolRepository } from '../external-tool/external-tool.repository';
import { RunnerRepository } from '../runner/runner.repository';
import { PromptTemplates } from '../skill/prompt-templates';
import { SkillRepository } from '../skill/skill.repository';
import { TaskEngine } from '../task/task-engine.policy';
import type { ConfigTrial } from './config-trial';
import { ConfigTrials } from './config-trial.policy';

/**
 * 견주는 설정 하나를 부르는 쪽의 트랜잭션에서 다룬다 (P7, AgentEdit과 같은 방식): 지금 값 읽기 · 후보 확인(승인할 때) ·
 * 반영(관리자의 adopt). 엔진 · 모델 · 커넥터는 에이전트 설정(AgentEdit.update, 관리자 고치기와 같은 줄), 지시문 틀은
 * 공간의 moida-runner 콘솔 판을 옮긴다(Skill.activate), 도구 설명은 mcp.tool_texts의 쓰는 판을 옮긴다(platform ToolTextTrials,
 * mcp가 등록). 새 엔진 어댑터를 만들지 않는다 (D27: 어댑터는 코드에)
 */
export class ConfigTarget {
  private static readonly REPO = 'repo';

  constructor(
    private readonly tx: Sql,
    private readonly spaceId: string,
    private readonly toolTexts: ToolTextTrials,
  ) {}

  /** 지금 값 (견주기의 current). 후보가 쓸 수 없는 값이면 RuleViolation */
  async check(trial: ConfigTrial, now: Date): Promise<string> {
    if (trial.kind === 'prompt') return this.checkPrompt(trial.candidate);
    if (trial.kind === 'tool_text') {
      const { tool, revision } = this.toolTextOf(trial);
      return this.toolTexts.current(this.tx, this.spaceId, tool, revision);
    }
    const agent = await this.agent(trial);
    const c = trial.candidate;
    switch (trial.kind) {
      case 'engine': {
        if (Engines.find(c) === null)
          throw new RuleViolation(`engine은 ${Engines.names().join(' · ')} 가운데 하나예요`);
        const live = await new RunnerRepository(this.tx).liveEngines(
          this.spaceId,
          TaskEngine.liveSince(now),
        );
        TaskEngine.assertLive([c], live);
        return agent.tool;
      }
      case 'model':
        if (AgentRuntime.model(c) === '') throw new RuleViolation('견줄 모델 이름이 있어야 해요');
        return agent.model;
      default: {
        if (agent.externalTools.includes(c)) throw new RuleViolation(`이미 쓰는 커넥터예요: ${c}`);
        const missing = await new ExternalToolRepository(this.tx).missing(this.spaceId, [c]);
        if (missing.length > 0) throw new RuleViolation(`없는 커넥터예요: ${c}`);
        return agent.externalTools.join(', ');
      }
    }
  }

  /** 관리자가 반영한다: 에이전트 설정을 바꾸거나 지시문 틀의 쓸 판을 옮긴다 (저장까지) */
  async apply(trial: ConfigTrial, now: Date): Promise<void> {
    if (trial.kind === 'prompt') {
      const skills = new SkillRepository(this.tx);
      const skill = await skills.lockByName(this.spaceId, PromptTemplates.SKILL);
      if (skill === null) throw new NotFound('지시문 틀의 콘솔 판이 없어요');
      skill.activate(Number(trial.candidate), now);
      await skills.save(skill);
      return;
    }
    if (trial.kind === 'tool_text') {
      const { tool, revision } = this.toolTextOf(trial);
      await this.toolTexts.activate(this.tx, this.spaceId, tool, revision, now);
      return;
    }
    const agent = await this.agent(trial);
    const c = trial.candidate;
    const changes =
      trial.kind === 'engine'
        ? { tool: c, model: '', effort: '' }
        : trial.kind === 'model'
          ? { model: c }
          : { external_tools: [...agent.externalTools, c] };
    const edited = await new AgentEdit(this.tx, this.spaceId).update(
      UpdateAgentInput.from(agent.id, { ...changes, version: agent.version }),
    );
    await new AgentRepository(this.tx).save(edited);
  }

  private async checkPrompt(candidate: string): Promise<string> {
    const skills = new SkillRepository(this.tx);
    const revision = Number(candidate);
    if ((await skills.revisionOf(this.spaceId, PromptTemplates.SKILL, revision)) === null)
      throw new RuleViolation(`지시문 틀에 버전 ${revision}이 없어요`);
    const active = await skills.activeRevision(this.spaceId, PromptTemplates.SKILL);
    return active === null ? ConfigTarget.REPO : String(active.revision);
  }

  private toolTextOf(trial: ConfigTrial): { tool: string; revision: number } {
    const parsed = ConfigTrials.toolText(trial.candidate);
    if (parsed === null)
      throw new RuleViolation(`도구 설명 후보의 모양이 틀려요: ${trial.candidate}`);
    return parsed;
  }

  private async agent(trial: ConfigTrial): Promise<Agent> {
    if (trial.agentId === null) throw new RuleViolation('agent_id가 있어야 해요');
    return new AgentRepository(this.tx).load(this.spaceId, trial.agentId);
  }
}
