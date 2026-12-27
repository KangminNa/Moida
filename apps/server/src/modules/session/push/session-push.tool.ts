import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import type { SessionPushView } from './session.view';
import { SessionPushInput } from './session-push.input';
import { SessionPushService } from './session-push.service';

// 세션 원본 올리기 (S1b). 설명 · 칸 설명은 session.tools.ko.json에. sessions 권한의 기기(moida session 명령)와
// run 권한의 서버 러너(task_id로 Moda 세션, S1c)

/** session_push { request_id, tool, file_key, from_byte, data?, title? }: 세션 파일의 원본을 바이트 자리로 이어 올린다 */
@Injectable()
export class SessionPushTool extends BaseTool {
  readonly name = 'session_push';
  override readonly team = true;
  readonly scope = Actor.SESSIONS;
  /** 서버 러너는 run 권한으로 Moda 세션을 넣는다 (task_id와 함께, S1c) */
  override readonly orScope = Actor.RUN;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      request_id: BaseTool.REQUEST_ID,
      tool: { type: 'string', enum: ['claude_code', 'codex'] },
      file_key: { type: 'string', minLength: 1, maxLength: SessionPushInput.FILE_KEY_MAX },
      from_byte: { type: 'integer', minimum: 0 },
      data: { type: 'string' },
      task_id: { type: 'string', format: 'uuid' },
      title: { type: 'string', minLength: 1, maxLength: SessionPushInput.TITLE_MAX },
      repo: { type: 'string', minLength: 1, maxLength: SessionPushInput.REPO_MAX },
    },
    required: ['request_id', 'tool', 'file_key', 'from_byte'],
  };

  constructor(private readonly service: SessionPushService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionPushView> {
    return this.service.push(actor, SessionPushInput.fromTool(raw));
  }
}
