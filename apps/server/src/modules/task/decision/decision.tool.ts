import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { TurnBudgetService } from '../chat/turn-budget.service';
import { DECISION_KIND } from '../task.tables';
import { Decision } from './decision';
import { DecisionListInput, DecisionNoteInput, TurnStopInput } from './decision.input';
import { DecisionQuery } from './decision.query';
import { DecisionService } from './decision.service';
import type { DecisionListView, DecisionView } from './decision.view';

// 판단 기록 도구 (2026-12-09). 설명 · 칸 설명은 task.tools.ko.json에 적는다.

/** decision_note: 판단 한 줄을 남긴다 (추가만) */
@Injectable()
export class DecisionNoteTool extends BaseTool {
  readonly name = 'decision_note';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      code: { type: 'string', maxLength: Decision.CODE_MAX },
      reason: { type: 'string', maxLength: Decision.REASON_MAX },
      choice: { type: 'object' },
      rejected: {
        type: 'array',
        maxItems: Decision.REJECTED_MAX,
        items: { type: 'string', maxLength: DecisionNoteInput.REJECTED_LINE_MAX },
      },
    },
    required: ['code', 'reason'],
  };

  constructor(private readonly service: DecisionService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<DecisionView> {
    return this.service.note(actor, DecisionNoteInput.from(raw));
  }
}

/** decisions: 지난 판단과 붙은 점수 (최근 것부터) */
@Injectable()
export class DecisionsTool extends BaseTool {
  readonly name = 'decisions';
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      kind: { type: 'string', enum: [...DECISION_KIND] },
      code: { type: 'string', maxLength: Decision.CODE_MAX },
      here: { type: 'boolean' },
      limit: { type: 'integer', minimum: 1, maximum: DecisionListInput.LIMIT_MAX },
    },
  };

  constructor(private readonly query: DecisionQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<DecisionListView> {
    return this.query.list(actor, DecisionListInput.from(raw));
  }
}

/** turn_stop: Moda가 대화의 요청을 지금 끝낸다 (도는 일을 거두고 가장 나은 회차로 카드) */
@Injectable()
export class TurnStopTool extends BaseTool {
  readonly name = 'turn_stop';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      code: { type: 'string', maxLength: Decision.CODE_MAX },
      reason: { type: 'string', maxLength: Decision.REASON_MAX },
    },
    required: ['reason'],
  };

  constructor(private readonly budget: TurnBudgetService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<DecisionView> {
    return this.budget.stopByModa(actor, TurnStopInput.from(raw));
  }
}
