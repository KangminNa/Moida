import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { SaveJudgmentsInput } from './judgment.input';
import { JudgmentService } from './judgment.service';
import type { JudgmentsSavedView } from './judgment.view';

// 판정 남기기 (MCP save_judgments, docs/검색.md 13c): 판정 일의 작업 토큰만, 표본 안의 (열쇠, 카드)만
@Injectable()
export class SaveJudgmentsTool extends BaseTool {
  readonly name = 'save_judgments';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      run_id: { type: 'string', format: 'uuid' },
      items: {
        type: 'array',
        maxItems: SaveJudgmentsInput.MAX,
        items: {
          type: 'object',
          properties: {
            key: { type: 'string', maxLength: 600 },
            card_id: { type: 'string', format: 'uuid' },
            grade: { type: 'integer', minimum: 0, maximum: 2 },
          },
          required: ['key', 'card_id', 'grade'],
        },
      },
    },
    required: ['run_id', 'items'],
  };

  constructor(private readonly service: JudgmentService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<JudgmentsSavedView> {
    return this.service.saveByAgent(actor, SaveJudgmentsInput.from(raw));
  }
}
