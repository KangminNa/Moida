import type { Sql } from '../../platform';
import { Agent } from './agent';
import { AgentRepository } from './agent.repository';
import { AgentRoles } from './agent-roles';

/**
 * 공간의 역할 에이전트를 갖춘다 (2026-11-28, AgentRoles · agent-roles.json). 부르는 쪽의 트랜잭션에서, 대표의 advisory 잠금
 * (AgentRepository.lockLeadSlot) 뒤에 부른다: 대표를 처음 만들 때(AgentEdit.lead)와 서버를 켤 때(AgentService) 공간마다.
 * 없는 역할은 대표의 AI 도구로 만들고, 이름 · 역할 설명이 정의 파일과 다르면 맞춘다(설정 판을 쌓는다).
 * 대표에게 검토자가 없고 검토자 역할 에이전트의 AI 도구가 대표와 다르면 짝짓는다 (같은 AI끼리는 검토자가 되지 못한다).
 * MCP를 붙인 뒤에 생긴 역할 에이전트(허락을 받은 적 없음)에게는 켠 MCP를 모두 허락한다: 관리자가 MCP를 붙이면 그때 있던
 * 에이전트가 모두 받으므로 늦게 생긴 에이전트도 같게 (2026-12-14, 붙인 Google 캘린더를 아무 에이전트도 쓰지 못했다)
 */
export class AgentRoster {
  constructor(
    private readonly tx: Sql,
    private readonly spaceId: string,
  ) {}

  async ensure(lead: Agent, now: Date): Promise<void> {
    const agents = new AgentRepository(this.tx);
    const have = new Map((await agents.presets(this.spaceId)).map((a) => [a.preset, a]));
    const tools = await agents.activeTools(this.spaceId);
    const fresh = await agents.neverPlugged(this.spaceId);
    for (const def of AgentRoles.ALL) {
      const found = have.get(def.key);
      if (!found) {
        const made = Agent.openPreset(this.spaceId, def, lead.tool, now);
        AgentRoster.plug(made, tools);
        await agents.save(made);
        have.set(def.key, made);
      } else {
        const renamed = found.name !== def.name || found.role !== def.role;
        if (renamed) found.edit(AgentRoles.fieldsOf(def));
        const plugged = fresh.has(found.id) && AgentRoster.plug(found, tools);
        if (renamed || plugged) await agents.save(found);
      }
    }
    const reviewer = have.get('reviewer');
    if (reviewer && lead.reviewerId === null && reviewer.tool !== lead.tool) {
      lead.pairReviewer(reviewer);
      await agents.save(lead);
    }
  }

  /** 켠 MCP를 허락한다 (자리가 남는 만큼). 하나라도 더했으면 true */
  private static plug(agent: Agent, tools: readonly string[]): boolean {
    const before = agent.externalTools.length;
    for (const name of tools) if (agent.toolProblem(name) === null) agent.plugTool(name);
    return agent.externalTools.length !== before;
  }
}
