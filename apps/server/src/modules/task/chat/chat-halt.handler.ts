import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent } from '../../platform';
import { ChatService } from './chat.service';

// 허브의 멈춤 단축키 (H4h 2026-12-19, docs/허브.md 5g): 그 컴퓨터의 사람이 멈추면 허브는 제 스크립트 · 셸을 멈추고
// 서버에 halt를 보낸다. hub 모듈은 task를 모르므로 이벤트로 받아 그 컴퓨터를 향한 대화의 도는 일을 거둔다
@Injectable()
export class ChatHaltHandler extends BaseHandler {
  static readonly TOPIC = 'hub.computer.halted';

  constructor(private readonly chats: ChatService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const hubId = event.text('hubId');
    if (hubId === null) return;
    await this.chats.haltAimedAt(event.spaceId, hubId);
  }
}
