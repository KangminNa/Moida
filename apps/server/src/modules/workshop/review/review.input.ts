import { BaseRequest } from '../../platform';

// 검토 입력 (docs/작업장.md 14.6). 판정 값 · 요약 길이의 뜻은 Review가 본다

/** MCP room_review_done { review_id, verdict, summary } (검토 에이전트) */
export class ReviewDoneInput extends BaseRequest {
  private constructor(
    readonly reviewId: string,
    readonly verdict: string,
    readonly summary: string,
  ) {
    super();
  }

  static fromTool(raw: unknown): ReviewDoneInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new ReviewDoneInput(f.uuid('review_id'), f.text('verdict', 10), f.text('summary', 500)),
    );
  }
}
