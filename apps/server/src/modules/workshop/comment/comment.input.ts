import { BaseRequest } from '../../platform';

// 댓글 입력 (docs/작업장.md 12.4 · 12.5). 주인 · 회원이 같은 모양을 보낸다

/** 새 댓글 { body, itemVersionId?, anchor? } (anchor는 화면이 정한 자리, 객체) */
export class CommentInput extends BaseRequest {
  private constructor(
    readonly body: string,
    readonly itemVersionId: string | null,
    readonly anchor: Readonly<Record<string, unknown>> | null,
    /** 검토 에이전트의 교정이면 그 검토 (MCP만, W3e-2) */
    readonly reviewId: string | null = null,
  ) {
    super();
  }

  static from(raw: unknown): CommentInput {
    return BaseRequest.read(raw, (f) => {
      const versionId =
        f.optionalText('itemVersionId', 36) === null ? null : f.uuid('itemVersionId');
      const anchor = f.optionalRecord('anchor');
      return new CommentInput(
        f.text('body', 2000),
        versionId,
        Object.keys(anchor).length === 0 ? null : anchor,
      );
    });
  }

  /** 판 없이 자리만 정한 댓글 (W3f-1 디자인 댓글) */
  static of(
    body: string,
    anchor: Readonly<Record<string, unknown>>,
    reviewId: string | null,
  ): CommentInput {
    return new CommentInput(body, null, anchor, reviewId);
  }

  /** MCP room_comment { body, item_version_id?, anchor?, review_id? } (W1b-3, 검토 W3e-2) */
  static fromTool(raw: unknown): CommentInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    const base = CommentInput.from({ ...body, itemVersionId: body.item_version_id });
    const reviewId = BaseRequest.read(body, (f) =>
      f.optionalText('review_id', 36) === null ? null : f.uuid('review_id'),
    );
    return new CommentInput(base.body, base.itemVersionId, base.anchor, reviewId);
  }
}

/**
 * MCP room_design_comment { item_id, page_id, board_id, x, y, body, review_id? } (W3f-1): 원본 Penpot 파일의 보드 위 자리에
 * 남기는 댓글. Moida 댓글의 자리(anchor)는 { penpot: { itemId, pageId, boardId, x, y } }
 */
export class DesignCommentInput extends BaseRequest {
  private constructor(
    readonly itemId: string,
    readonly pageId: string,
    readonly boardId: string,
    readonly x: number,
    readonly y: number,
    readonly comment: CommentInput,
  ) {
    super();
  }

  static from(raw: unknown): DesignCommentInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    const at = BaseRequest.read(body, (f) => ({
      itemId: f.uuid('item_id'),
      pageId: f.uuid('page_id'),
      boardId: f.uuid('board_id'),
      x: f.integer('x', -1_000_000, 1_000_000),
      y: f.integer('y', -1_000_000, 1_000_000),
    }));
    const base = CommentInput.fromTool({ body: body.body, review_id: body.review_id });
    return new DesignCommentInput(
      at.itemId,
      at.pageId,
      at.boardId,
      at.x,
      at.y,
      CommentInput.of(base.body, { penpot: at }, base.reviewId),
    );
  }
}

/** 끝내기 · 되돌리기 { version, resolved } */
export class ResolveInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly resolved: boolean,
  ) {
    super();
  }

  static from(id: string, raw: unknown): ResolveInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new ResolveInput(f.uuid('id'), f.version(), f.boolean('resolved')),
    );
  }
}
