import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { SessionShare } from './session-share';
import { SessionShareMarkInput } from './session-share.input';
import { SessionShareQuery } from './session-share.query';
import { SessionShareService } from './session-share.service';
import type { SessionSharedView } from './session-share.view';

// 앱의 세션 탭이 부르는 MCP 도구 (F3). 붙이기는 기기의 일이라 작업 토큰(Moda)의 목록에는 없다. 설명은 session.tools.ko.json에
abstract class ShareTool extends BaseTool {
  readonly scope = Actor.MEMORY;

  override allows(actor: Actor): boolean {
    return super.allows(actor) && !actor.can(Actor.AGENT);
  }
}

/** session_shared: 이 기기가 최근에 붙인 지난 세션과 30일 성적 */
@Injectable()
export class SessionSharedTool extends ShareTool {
  readonly name = 'session_shared';
  override readonly team = true;
  readonly readOnly = true;
  readonly inputSchema = { properties: {} };

  constructor(private readonly query: SessionShareQuery) {
    super();
  }

  handle(actor: Actor): Promise<SessionSharedView> {
    return this.query.shared(actor);
  }
}

/** session_share_mark: 붙인 회차가 안 맞았다 · 그 세션을 보내지 않는다. 되돌리기는 없다 (웹에서 관리자만) */
@Injectable()
export class SessionShareMarkTool extends ShareTool {
  readonly name = 'session_share_mark';
  override readonly team = true;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', minLength: 1, maxLength: 100 },
      plan_id: { type: 'string', format: 'uuid' },
      session_id: { type: 'string', format: 'uuid' },
      n: { type: 'integer', minimum: 1 },
      mark: { type: 'string', enum: [...SessionShare.BY_DEVICE] },
    },
    required: ['request_id', 'plan_id', 'session_id', 'n', 'mark'],
  };

  constructor(private readonly service: SessionShareService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionSharedView> {
    return this.service.mark(actor, SessionShareMarkInput.fromTool(raw));
  }
}
