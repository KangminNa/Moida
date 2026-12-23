import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { RunLiveInput } from './run-live.input';
import { RunLiveService } from './run-live.service';
import type { RunLiveKeptView } from './run-live.view';

/** 실시간 보기 (2026-12-10): 러너가 쓰는 중인 답 · 생각 · 하는 일을 보낸다. 서버 메모리에만, 대화 화면이 SSE로 받는다 */
@Injectable()
export class RunLiveTool extends BaseTool {
  readonly name = 'run_live';
  override readonly team = true;
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      task_id: { type: 'string', format: 'uuid' },
      text: { type: 'string', maxLength: RunLiveInput.TEXT_MAX },
      thinking: { type: 'string', maxLength: RunLiveInput.THINKING_MAX },
      doing: { type: 'string', maxLength: RunLiveInput.DOING_MAX },
    },
    required: ['task_id'],
  };

  constructor(private readonly live: RunLiveService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<RunLiveKeptView> {
    return this.live.keep(actor, RunLiveInput.from(raw));
  }
}
