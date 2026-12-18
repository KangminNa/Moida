import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { HubL2AnswerInput, HubL2TakeInput } from './hub-l2.input';
import { HubL2Service } from './hub-l2.service';
import type { HubL2AnswerView, HubL2TakeView } from './hub-l2.view';

// 서버 러너가 허브의 빠른 모델을 대신하는 도구 (T2 2026-12-18). 설명은 hub.tools.ko.json

/** hub_l2_take: 허브들이 물은 것을 꺼낸다 (없으면 기다린다) */
@Injectable()
export class HubL2TakeTool extends BaseTool {
  readonly name = 'hub_l2_take';
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      wait_seconds: { type: 'integer', minimum: 0, maximum: 25 },
      limit: { type: 'integer', minimum: 1, maximum: 8 },
    },
  };

  constructor(private readonly service: HubL2Service) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<HubL2TakeView> {
    return this.service.take(actor, HubL2TakeInput.from(raw));
  }
}

/** hub_l2_answer: 꺼낸 물음 하나의 답 (모델의 글 그대로, 허브가 명령으로 읽는다) */
@Injectable()
export class HubL2AnswerTool extends BaseTool {
  readonly name = 'hub_l2_answer';
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      id: { type: 'string', format: 'uuid' },
      text: { type: 'string', maxLength: HubL2AnswerInput.TEXT_MAX },
      error: { type: 'string', maxLength: 300 },
    },
    required: ['id'],
  };

  constructor(private readonly service: HubL2Service) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<HubL2AnswerView> {
    return this.service.answer(actor, HubL2AnswerInput.from(raw));
  }
}
