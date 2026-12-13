import { Injectable } from '@nestjs/common';
import { Actor } from '../base/actor';
import { BaseTool } from '../base/base-tool';
import { ErrorMark } from './error-mark';
import { ErrorMarksInput, SettleErrorMarkInput } from './error-mark.input';
import { ErrorMarkQuery } from './error-mark.query';
import { ErrorMarkService } from './error-mark.service';
import type { ErrorMarkListView, ErrorMarkView } from './error-mark.view';

/** error_marks { status?, id? }: 서버가 모은 오류 (작업 토큰만, 설명은 platform.tools.ko.json) */
@Injectable()
export class ErrorMarksTool extends BaseTool {
  readonly name = 'error_marks';
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      status: { type: 'string', enum: ['open', 'fixing', 'fixed', 'ignored', 'all'] },
      id: { type: 'string', format: 'uuid' },
    },
  };

  constructor(private readonly marks: ErrorMarkQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ErrorMarkListView> {
    return this.marks.list(actor, ErrorMarksInput.from(raw));
  }
}

/** error_mark_settle { id, state, note }: 오류 하나의 상태 (고치는 중 · 우리 탓 아님 · 다시 열기) */
@Injectable()
export class ErrorMarkSettleTool extends BaseTool {
  readonly name = 'error_mark_settle';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      id: { type: 'string', format: 'uuid' },
      state: { type: 'string', enum: ['fixing', 'ignored', 'open'] },
      note: { type: 'string', maxLength: ErrorMark.NOTE_MAX },
    },
    required: ['id', 'state'],
  };

  constructor(private readonly marks: ErrorMarkService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ErrorMarkView> {
    return this.marks.settle(actor, SettleErrorMarkInput.from(raw));
  }
}
