import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ChatReadInput } from './chat-read.input';
import { ChatReadQuery } from './chat-read.query';
import type { ChatReadView } from './chat-read.view';

// 대화의 앞 회차 읽기 (S1c). 설명 · 칸 설명은 task.tools.ko.json에. Moda(작업 토큰)만, 읽기만

/** chat_read { chat_id?, from_turn, to_turn? }: 대화의 회차 범위 (10회차까지) */
@Injectable()
export class ChatReadTool extends BaseTool {
  readonly name = 'chat_read';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      chat_id: { type: 'string', format: 'uuid' },
      from_turn: { type: 'integer', minimum: 1 },
      to_turn: { type: 'integer', minimum: 1 },
    },
    required: ['from_turn'],
  };

  constructor(private readonly query: ChatReadQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ChatReadView> {
    return this.query.read(actor, ChatReadInput.fromTool(raw));
  }
}
