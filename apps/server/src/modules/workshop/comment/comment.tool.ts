import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import type { CommentView } from '../item/item.view';
import { CommentInput, DesignCommentInput } from './comment.input';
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

/** AI의 디자인 댓글 (W3f-1): 원본 Penpot 파일의 보드 위에 Moda 에이전트로 */
@Injectable()
export class RoomDesignCommentTool extends BaseTool {
  readonly name = 'room_design_comment';
  readonly scope = Actor.AGENT;
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      item_id: { type: 'string', format: 'uuid' },
      page_id: { type: 'string', format: 'uuid' },
      board_id: { type: 'string', format: 'uuid' },
      x: { type: 'integer' },
      y: { type: 'integer' },
      body: { type: 'string', minLength: 1, maxLength: 2000 },
      review_id: { type: 'string', format: 'uuid' },
    },
    required: ['item_id', 'page_id', 'board_id', 'x', 'y', 'body'],
  };

  constructor(private readonly service: CommentService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<CommentView> {
    return this.service.createDesign(actor, DesignCommentInput.from(raw));
  }
}
