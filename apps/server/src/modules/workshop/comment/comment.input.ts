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
