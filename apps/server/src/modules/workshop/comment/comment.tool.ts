import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import type { CommentView } from '../item/item.view';
import { CommentInput } from './comment.input';
import { CommentService } from './comment.service';

// 에이전트의 댓글 (docs/작업장.md 12.6, W1b-3): 그 일의 작업에만. 설명 · 칸 설명은 workshop.tools.ko.json에

@Injectable()
export class RoomCommentTool extends BaseTool {
  readonly name = 'room_comment';
  readonly scope = Actor.AGENT;
  /** 회원의 AI(W3d)도: 토큰이 열린 작업 하나에서 */
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      body: { type: 'string', minLength: 1, maxLength: 2000 },
      item_version_id: { type: 'string', format: 'uuid' },
      anchor: { type: 'object' },
      review_id: { type: 'string', format: 'uuid' },
    },
    required: ['body'],
  };

  constructor(private readonly service: CommentService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<CommentView> {
    return this.service.createForWork(actor, CommentInput.fromTool(raw));
  }
}
