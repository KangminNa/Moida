import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ChatOptionsInput } from './chat-ask.input';
import { ChatOptionsQuery } from './chat-options.query';
import type { ChatOptionsView } from './chat-options.view';

/** chat_options: Moida 앱의 입력 칸이 모델 · 생각 정도를 고를 때 (팀원의 앱도). 바꾸기는 다음 말과 함께 (ask_agent) */
@Injectable()
export class ChatOptionsTool extends BaseTool {
  readonly name = 'chat_options';
  readonly scope = Actor.HUB;
  readonly readOnly = true;
  override readonly polled = true;
  override readonly team = true;
  readonly inputSchema = { properties: { chat_id: { type: 'string', format: 'uuid' } } };

  constructor(private readonly query: ChatOptionsQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ChatOptionsView> {
    return this.query.get(actor, ChatOptionsInput.from(raw).chatId);
  }
}
