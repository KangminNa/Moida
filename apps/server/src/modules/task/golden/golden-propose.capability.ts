import { Injectable } from '@nestjs/common';
import { Actor, BaseCapability, type CapabilityEffect } from '../../platform';
import { GOLDEN_TASK_KIND } from '../task.tables';
import { ProposeGoldenInput } from './golden.input';
import { GoldenService } from './golden.service';
import { GoldenTask } from './golden-task';

// 골든 과제 후보 올리기 (Moda 2 S4a, D10): MCP task_golden_propose { task_id, criteria, note?, kind? }. 효과 write라 바로 후보(proposed)로 쌓이고,
// 쓰이는 것은 관리자가 콘솔에서 고른 뒤다 (D10의 한 번 승인). Moda 에이전트의 일에서만 (GoldenService.propose)
@Injectable()
export class GoldenProposeCapability extends BaseCapability<ProposeGoldenInput> {
  readonly name = 'task.golden.propose';
  readonly effects: readonly CapabilityEffect[] = ['write'];
  readonly scope = Actor.AGENT;
  readonly inputSchema = {
    properties: {
      task_id: { type: 'string', format: 'uuid' },
      criteria: {
        type: 'array',
        minItems: 1,
        maxItems: GoldenTask.CRITERIA_MAX,
        items: { type: 'string', maxLength: GoldenTask.LINE_MAX },
      },
      note: { type: 'string', maxLength: GoldenTask.NOTE_MAX },
      kind: { type: 'string', enum: [...GOLDEN_TASK_KIND] },
    },
    required: ['task_id', 'criteria'],
  };

  constructor(private readonly golden: GoldenService) {
    super();
  }

  input(raw: unknown): ProposeGoldenInput {
    return ProposeGoldenInput.from(raw);
  }

  override async run(actor: Actor, input: ProposeGoldenInput): Promise<object> {
    return this.golden.propose(actor, input);
  }
}
