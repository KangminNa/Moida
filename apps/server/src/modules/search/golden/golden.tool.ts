import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { Golden } from './golden';
import { ProposeGoldenInput } from './golden.input';
import { GoldenService } from './golden.service';
import type { GoldenView } from './golden.view';

// 골든 질문 후보 (MCP propose_golden, docs/검색.md 13c): 제안 일의 작업 토큰만, 일마다 Golden.PER_RUN개까지. 관리자가 고른다
@Injectable()
export class ProposeGoldenTool extends BaseTool {
  readonly name = 'propose_golden';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      run_id: { type: 'string', format: 'uuid' },
      q: { type: 'string', maxLength: 200 },
      must: {
        type: 'array',
        maxItems: Golden.CARDS_MAX,
        items: { type: 'string', format: 'uuid' },
      },
      must_not: {
        type: 'array',
        maxItems: Golden.CARDS_MAX,
        items: { type: 'string', format: 'uuid' },
      },
    },
    required: ['run_id', 'q', 'must'],
  };

  constructor(private readonly service: GoldenService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<GoldenView> {
    return (await this.service.proposeByAgent(actor, ProposeGoldenInput.from(raw))).view();
  }
}
