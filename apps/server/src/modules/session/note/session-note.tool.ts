import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import type { SessionNoteAnswerView, SessionNoteTakeView } from './session-note.view';
import { SessionNoteAnswerInput, SessionNoteTakeInput } from './session-note-answer.input';
import { SessionNoteLearnService } from './session-note-learn.service';

// 지난 세션의 결론을 뽑는 큐의 도구 (docs/세션.md 13장). 설명은 session.tools.ko.json에

/** session_note_take: 서버 러너가 결론을 뽑을 세션 하나를 꺼낸다 */
@Injectable()
export class SessionNoteTakeTool extends BaseTool {
  readonly name = 'session_note_take';
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  override readonly polled = true;
  readonly inputSchema = { properties: {} };

  constructor(private readonly service: SessionNoteLearnService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionNoteTakeView> {
    return this.service.take(actor, SessionNoteTakeInput.fromTool(raw));
  }
}

/** session_note_answer: 꺼낸 세션의 답 (모델의 글 그대로) */
@Injectable()
export class SessionNoteAnswerTool extends BaseTool {
  readonly name = 'session_note_answer';
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      id: { type: 'string', format: 'uuid' },
      text: { type: 'string', maxLength: SessionNoteAnswerInput.TEXT_MAX },
      error: { type: 'string', maxLength: 300 },
    },
    required: ['id'],
  };

  constructor(private readonly service: SessionNoteLearnService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionNoteAnswerView> {
    return this.service.answer(actor, SessionNoteAnswerInput.fromTool(raw));
  }
}
