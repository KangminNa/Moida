import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent } from '../../platform';
import { ChatCopyService } from './chat-copy.service';

// 사본의 상태가 바뀌었다 (O2 2026-12-22, docs/허브.md 5n): 준비되면 그 대화의 기다리던 일을 사본에서 시작한다
@Injectable()
export class ChatCopyHandler extends BaseHandler {
  static readonly TOPIC = 'hub.workspace.changed';

  constructor(private readonly copies: ChatCopyService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const workspaceId = event.text('workspaceId');
    const chatId = event.text('chatId');
    if (workspaceId === null || chatId === null) return;
    await this.copies.follow(event.spaceId, chatId, workspaceId);
  }
}
