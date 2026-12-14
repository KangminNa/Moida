import type { Sql } from '../../platform';
import type { Agent } from './agent';
import { AgentRepository } from './agent.repository';

/**
 * 에이전트는 Moda 하나다 (2026-12-14, 사용자 "역할 에이전트 개념 지워. 모다가 필요한 하위들을 나눠서 할 수 있도록").
 * Moda가 스스로 계획하고 직접 하며, 나누기는 Moda 자신을 하나 더 띄우는 일이다 (DelegationPolicy). 그래서 공간에 남아 있는
 * 옛 역할 에이전트(agents.preset)는 휴지통으로 보내고, 아직 빌려 가지 않은 일 · 스케줄은 Moda에게 넘기며, 대표의 검토자 짝이
 * 그 에이전트였으면 푼다. 행은 지우지 않는다 (작업 · 결재 · 설정 판이 가리킨다, 원칙 2). MCP는 허락 없이 Moda가 모두 쓴다
 * (ExternalToolQuery.forJob). 부르는 쪽의 트랜잭션에서, 대표의 advisory 잠금 뒤에 부른다: 대표를 처음 만들 때(AgentEdit.lead)와
 * 서버를 켤 때(AgentService) 공간마다. 두 번 돌아도 같다
 */
export class LeadOnly {
  constructor(
    private readonly tx: Sql,
    private readonly spaceId: string,
  ) {}

  async ensure(lead: Agent, now: Date): Promise<void> {
    const agents = new AgentRepository(this.tx);
    const old = await agents.presets(this.spaceId);
    if (old.length === 0) return;
    await agents.handOver(
      this.spaceId,
      old.map((a) => a.id),
      lead.id,
    );
    for (const agent of old) {
      agent.retire(now);
      await agents.save(agent);
    }
    if (lead.reviewerId !== null && old.some((a) => a.id === lead.reviewerId)) {
      lead.pairReviewer(null);
      await agents.save(lead);
    }
  }
}
