import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { AppNoteAnswerInput } from './app-note.input';
import { AppNoteService } from './app-note.service';
import type { AppNoteAnswerView, AppNoteTakeView } from './app-note.view';

// 사용법 정리 큐의 도구 (V3b, docs/허브.md 5r장). 서버 러너만. 설명은 hub.tools.ko.json

/** hub_note_take: 정리할 자취 하나를 꺼낸다 */
@Injectable()
export class HubNoteTakeTool extends BaseTool {
  readonly name = 'hub_note_take';
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  readonly inputSchema = { properties: {} };

  constructor(private readonly service: AppNoteService) {
    super();
  }

  handle(actor: Actor): Promise<AppNoteTakeView> {
    return this.service.take(actor);
  }
}

/** hub_note_answer: 꺼낸 것의 답 */
@Injectable()
export class HubNoteAnswerTool extends BaseTool {
  readonly name = 'hub_note_answer';
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      id: { type: 'string', format: 'uuid' },
      text: { type: 'string', maxLength: AppNoteAnswerInput.TEXT_MAX },
      error: { type: 'string', maxLength: 300 },
    },
    required: ['id'],
  };

  constructor(private readonly service: AppNoteService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<AppNoteAnswerView> {
    return this.service.answer(actor, AppNoteAnswerInput.fromTool(raw));
  }
}
