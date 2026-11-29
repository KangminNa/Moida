import type { SettingChangeInput, SettingShape, Sql } from '../../platform';
import type { Agent } from './agent';
import { AgentRepository } from './agent.repository';
import { AgentEdit } from './agent-edit';

/**
 * 전달 전 검토의 횟수 바꾸기 한 번을 부르는 쪽의 트랜잭션에서 (2026-11-29, ChatGate). 공간에 하나(대표의 review_rounds)라
 * target one이다: 대표는 팀 목록(get_settings team)에 보이지 않고 대표의 다른 칸은 관리자만 바꾸지만, 이 칸은 대표가
 * propose_setting으로 제안하고 관리자가 승인하면 바뀐다. 관리자의 고치기(PATCH api/agents/:id reviewRounds)와 같은 규칙(AgentLead.rounds)
 */
export class LeadReviewEdit {
  /** 대화로 바꾸는 전달 전 검토 (get_settings review · propose_setting review) */
  static readonly SETTING: SettingShape = {
    setting: 'review',
    list: 'review',
    ops: ['edit'],
    fields: ['review_rounds_max'],
    target: 'one',
    versioned: true,
    grants: [],
  };

  constructor(
    private readonly tx: Sql,
    private readonly spaceId: string,
  ) {}

  /** 대표가 없으면 만든다 (첫 대화 전). version은 대표의 것. 보내지 않은 칸은 그대로 */
  async apply(change: SettingChangeInput, now: Date): Promise<Agent> {
    const found = await new AgentEdit(this.tx, this.spaceId).lead(now);
    const lead = await new AgentRepository(this.tx).lock(this.spaceId, found.id);
    lead.assertVersion(change.version);
    const rounds = change.body.review_rounds_max;
    if (rounds !== undefined) lead.edit({ review_rounds: Number(rounds) });
    return lead;
  }
}
