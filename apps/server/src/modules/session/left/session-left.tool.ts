import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { SessionLeftService } from './session-left.service';
import type { SessionLeftAnswerView, SessionLeftTakeView } from './session-left.view';
import { SessionLeftAnswerInput, SessionLeftTakeInput } from './session-left-answer.input';

// 다른 세션에서 끝난 일을 끄는 큐의 도구 (docs/세션.md 13c장). 설명은 session.tools.ko.json에

/** session_left_take: 서버 러너가 남은 일과 견줄 세션 하나를 꺼낸다 */
@Injectable()
export class SessionLeftTakeTool extends BaseTool {
  readonly name = 'session_left_take';
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  override readonly polled = true;
  readonly inputSchema = { properties: {} };

  constructor(private readonly service: SessionLeftService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionLeftTakeView> {
    return this.service.take(actor, SessionLeftTakeInput.fromTool(raw));
  }
}

/** session_left_answer: 꺼낸 세션의 답 (모델의 글 그대로) */
@Injectable()
export class SessionLeftAnswerTool extends BaseTool {
  readonly name = 'session_left_answer';
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      id: { type: 'string', format: 'uuid' },
      text: { type: 'string', maxLength: SessionLeftAnswerInput.TEXT_MAX },
      error: { type: 'string', maxLength: 300 },
    },
    required: ['id'],
  };

  constructor(private readonly service: SessionLeftService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionLeftAnswerView> {
    return this.service.answer(actor, SessionLeftAnswerInput.fromTool(raw));
  }
}
