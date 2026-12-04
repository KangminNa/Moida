import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { Trial } from './trial';
import { ProposeTrialInput } from './trial.input';
import { TrialService } from './trial.service';
import type { TrialView } from './trial.view';

// 견주기 제안 (MCP propose_search_trial, docs/검색.md 13c): 제안 일의 작업 토큰만. 서버가 견주고 시범한 뒤 관리자가 반영한다
@Injectable()
export class ProposeSearchTrialTool extends BaseTool {
  readonly name = 'propose_search_trial';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      run_id: { type: 'string', format: 'uuid' },
      add_rules: {
        type: 'array',
        maxItems: Trial.LINES_MAX,
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', maxLength: 20 },
            term: { type: 'string', maxLength: 60 },
            value: { type: 'object' },
          },
          required: ['kind', 'term'],
        },
      },
      retire_rule_ids: {
        type: 'array',
        maxItems: Trial.LINES_MAX,
        items: { type: 'string', format: 'uuid' },
      },
      weights: { type: 'object' },
      why: { type: 'string', maxLength: 500 },
    },
    required: ['run_id', 'why'],
  };

  constructor(private readonly service: TrialService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<TrialView> {
    return (await this.service.proposeByAgent(actor, ProposeTrialInput.from(raw))).view();
  }
}
