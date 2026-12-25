import type { ReviewItemRow } from './tables';

/** PR에 달린 의견들 (콘솔, O6b) */
export class ReviewItemsView {
  constructor(private readonly rows: readonly ReviewItemRow[]) {}

  toJSON() {
    return {
      items: this.rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        path: r.path,
        line: r.line,
        url: r.url || null,
        words: (r.comments as { id: string; author: string; body: string }[]).map(
          ({ id, author, body }) => ({ id, author, body }),
        ),
        status: r.status,
        result: r.result,
        reply: r.reply,
        /** asked 올리는 중 · sent · failed */
        replyStatus: r.reply_status,
        replyError: r.reply_error,
        saidAt: r.said_at.toISOString(),
      })),
    };
  }
}

/** code_review_answer의 답 (Moda에게): 아직 답하지 않은 의견 */
export class ReviewAnsweredView {
  constructor(private readonly left: readonly string[]) {}

  toJSON() {
    return { left: this.left };
  }
}

/** 올릴 답글 (반복 작업에게) */
export class RepliesView {
  constructor(private readonly rows: readonly ReviewItemRow[]) {}

  toJSON() {
    return {
      replies: this.rows.map((r) => ({
        id: r.id,
        threadId: r.thread_id,
        kind: r.kind,
        body: r.reply,
        since: (r.reply_asked_at ?? r.updated_at).toISOString(),
      })),
    };
  }
}
