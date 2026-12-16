import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import type { SessionPushView } from './session.view';
import { SessionPushInput } from './session-push.input';
import { SessionPushService } from './session-push.service';

// 세션 원본 올리기 (S1b). 설명 · 칸 설명은 session.tools.ko.json에. sessions 권한의 기기만 (moida session 명령)

/** session_push { request_id, tool, file_key, from_byte, data }: 세션 파일의 원본을 바이트 자리로 이어 올린다 */
@Injectable()
export class SessionPushTool extends BaseTool {
  readonly name = 'session_push';
  readonly scope = Actor.SESSIONS;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      request_id: BaseTool.REQUEST_ID,
      tool: { type: 'string', enum: ['claude_code', 'codex'] },
      file_key: { type: 'string', minLength: 1, maxLength: SessionPushInput.FILE_KEY_MAX },
      from_byte: { type: 'integer', minimum: 0 },
      data: { type: 'string', minLength: 1 },
    },
    required: ['request_id', 'tool', 'file_key', 'from_byte', 'data'],
  };

  constructor(private readonly service: SessionPushService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionPushView> {
    return this.service.push(actor, SessionPushInput.fromTool(raw));
  }
}
