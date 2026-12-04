import { Injectable } from '@nestjs/common';
import { Actor, BaseCapability, type CapabilityEffect } from '../../platform';
import { CONFIG_TRIAL_KIND } from '../task.tables';
import { ConfigTrial } from './config-trial';
import { ProposeTrialInput } from './config-trial.input';
import { ConfigTrialService } from './config-trial.service';

// 설정 견주기 제안 (docs/운영.md 13.5 P7): MCP task_trial_propose { kind, agent_id?, candidate, reason, cost_margin? }. 효과 write라
// 바로 제안(proposed)으로 쌓이고, 골든 비교는 관리자가 설정 › 에이전트 › 견주기에서 승인한 뒤 돈다. 반영도 관리자가 한다.
// Moda 에이전트의 일에서만 (ConfigTrialService.propose)
@Injectable()
export class ConfigTrialProposeCapability extends BaseCapability<ProposeTrialInput> {
  readonly name = 'task.trial.propose';
  readonly effects: readonly CapabilityEffect[] = ['write'];
  readonly scope = Actor.AGENT;
  readonly inputSchema = {
    properties: {
      kind: { type: 'string', enum: [...CONFIG_TRIAL_KIND] },
      agent_id: { type: 'string', format: 'uuid' },
      candidate: { type: 'string', maxLength: 120 },
      reason: { type: 'string', maxLength: ConfigTrial.REASON_MAX },
      cost_margin: { type: 'integer', minimum: 0, maximum: 200 },
    },
    required: ['kind', 'candidate', 'reason'],
  };

  constructor(private readonly trials: ConfigTrialService) {
    super();
  }

  input(raw: unknown): ProposeTrialInput {
    return ProposeTrialInput.from(raw);
  }

  override async run(actor: Actor, input: ProposeTrialInput): Promise<object> {
    return (await this.trials.propose(actor, input)).view().toJSON();
  }
}
