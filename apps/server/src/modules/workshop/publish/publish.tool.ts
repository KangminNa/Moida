import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { Publish } from './publish';
import { PublishInput } from './publish.input';
import { PublishService } from './publish.service';
import type { PublishView } from './publish.view';

/** 발행 계획 올리기 (W4c): 결과물 버전 하나를 구독 메일로 보낼 계획. 보낼 곳과 보내기는 관리자가 승인에서. 설명은 workshop.tools.ko.json */
@Injectable()
export class RoomPublishTool extends BaseTool {
  readonly name = 'room_publish';
  readonly scope = Actor.AGENT;
  /** 회원의 AI(W3d)도: 토큰이 열린 작업 하나에서, 편집 권한 이상 */
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', maxLength: 100 },
      item_id: { type: 'string', format: 'uuid' },
      version_n: { type: 'integer', minimum: 1 },
      subject: { type: 'string', minLength: 1, maxLength: Publish.SUBJECT_MAX },
      intro: { type: 'string', maxLength: Publish.INTRO_MAX },
    },
    required: ['item_id', 'subject'],
  };

  constructor(private readonly service: PublishService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<PublishView> {
    return this.service.put(actor, PublishInput.fromTool(raw));
  }
}
