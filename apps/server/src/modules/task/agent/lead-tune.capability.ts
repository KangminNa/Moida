import { Injectable } from '@nestjs/common';
import { Actor, BaseCapability, BaseRequest, type CapabilityEffect } from '../../platform';
import { AgentService } from './agent.service';
import { AgentLead } from './agent-lead.policy';

/** MCP task_lead_review_rounds의 입력 */
export class TuneRoundsInput extends BaseRequest {
  private constructor(readonly rounds: number) {
    super();
  }

  static from(raw: unknown): TuneRoundsInput {
    return BaseRequest.read(
      raw,
      (f) => new TuneRoundsInput(f.integer('rounds', AgentLead.ROUNDS_MIN, AgentLead.ROUNDS_MAX)),
    );
  }
}

// 검토 루프의 고치는 횟수를 Moda가 정한다 (Moda 2 S4a, D1: 품질 · 비용 칸은 Moda가 정하고 알린다).
// MCP task_lead_review_rounds { rounds }. 효과 tune이라 승인 없이 바로 바꾸고 관리자에게 한 줄로 알린다 (AgentService.tuneReviewRounds).
// 대표의 일에서만 부른다. 그 전의 설정 바꾸기 review(승인 뒤 적용)는 이 능력으로 합쳤다
@Injectable()
export class LeadReviewRoundsCapability extends BaseCapability<TuneRoundsInput> {
  readonly name = 'task.lead.review_rounds';
  readonly effects: readonly CapabilityEffect[] = ['tune'];
  readonly scope = Actor.AGENT;
  readonly inputSchema = {
    properties: {
      rounds: { type: 'integer', minimum: AgentLead.ROUNDS_MIN, maximum: AgentLead.ROUNDS_MAX },
    },
    required: ['rounds'],
  };

  constructor(private readonly agents: AgentService) {
    super();
  }

  input(raw: unknown): TuneRoundsInput {
    return TuneRoundsInput.from(raw);
  }

  override async run(actor: Actor, input: TuneRoundsInput): Promise<object> {
    return this.agents.tuneReviewRounds(actor, input.rounds);
  }
}
