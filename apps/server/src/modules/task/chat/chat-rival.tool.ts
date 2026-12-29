import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ChatRivalsInput, PickRivalInput } from './chat-rival.input';
import { ChatRivalQuery } from './chat-rival.query';
import { ChatRivalService } from './chat-rival.service';
import type { AppRivalsView } from './chat-rival.view';

// Moida 앱의 화면만 쓰는 도구 (O4b, docs/허브.md 5t장): 권한 hub는 앱의 로그인에만 있어 Moda · 연결한 도구에는 목록에도 보이지 않는다.
// 고르는 것은 사람이라 AI가 부르는 길을 만들지 않는다 (orScope를 두지 않는다). 팀원의 앱에는 까닭을 답한다

/** chat_rivals: 후보 고르기 칸과 비교 탭 */
@Injectable()
export class ChatRivalsTool extends BaseTool {
  readonly name = 'chat_rivals';
  readonly scope = Actor.HUB;
  readonly readOnly = true;
  override readonly polled = true;
  override readonly team = true;
  readonly inputSchema = { properties: { chat_id: { type: 'string', format: 'uuid' } } };

  constructor(private readonly query: ChatRivalQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<AppRivalsView> {
    return this.query.ofApp(actor, ChatRivalsInput.from(raw).chatId);
  }
}

/** pick_rival: 비교 탭에서 하나를 고르거나 모두 쓰지 않는다 */
@Injectable()
export class PickRivalTool extends BaseTool {
  readonly name = 'pick_rival';
  readonly scope = Actor.HUB;
  readonly readOnly = false;
  override readonly idempotent = true;
  override readonly team = true;
  readonly inputSchema = {
    properties: {
      chat_id: { type: 'string', format: 'uuid' },
      turn: { type: 'integer', minimum: 1 },
      version: { type: 'integer', minimum: 1 },
      task_id: { type: 'string', format: 'uuid' },
      none: { type: 'boolean' },
    },
    required: ['chat_id', 'turn', 'version'],
  };

  constructor(private readonly service: ChatRivalService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<AppRivalsView> {
    return this.service.pickInApp(actor, PickRivalInput.ofApp(raw));
  }
}
