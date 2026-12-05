import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ReviewDoneInput } from './review.input';
import { ReviewService } from './review.service';
import type { ReviewView } from './review.view';

// 검토 에이전트의 판정 (docs/작업장.md 14.6, W3e-2): 그 검토 일의 작업 토큰만. 설명 · 칸 설명은 workshop.tools.ko.json에
@Injectable()
export class RoomReviewDoneTool extends BaseTool {
  readonly name = 'room_review_done';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      review_id: { type: 'string', format: 'uuid' },
      verdict: { type: 'string', enum: ['pass', 'fix', 'reject'] },
      summary: { type: 'string', minLength: 1, maxLength: 500 },
    },
    required: ['review_id', 'verdict', 'summary'],
  };

  constructor(private readonly service: ReviewService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ReviewView> {
    return this.service.finish(actor, ReviewDoneInput.fromTool(raw));
  }
}
