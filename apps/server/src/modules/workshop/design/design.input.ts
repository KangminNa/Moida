import { BaseRequest } from '../../platform';

// AI 디자인 도구의 입력 (docs/작업장.md 14.7, W3f-1). MCP 칸 이름 그대로 (snake_case)

/** room_design { item_id } · room_design_shot { item_id, shape_id } */
export class DesignLookInput extends BaseRequest {
  private constructor(
    readonly itemId: string,
    /** 그림으로 받을 도형 (shot만). 'page'는 지금 페이지 전체 */
    readonly shapeId: string | null,
  ) {
    super();
  }

  static from(raw: unknown): DesignLookInput {
    return BaseRequest.read(
      raw,
      (f) => new DesignLookInput(f.uuid('item_id'), f.optionalText('shape_id', 100)),
    );
  }
}

/** room_design_code { item_id, code, note?, review_id? } */
export class DesignCodeInput extends BaseRequest {
  static readonly CODE_MAX = 20_000;

  private constructor(
    readonly itemId: string,
    readonly code: string,
    readonly note: string | null,
    readonly reviewId: string | null,
  ) {
    super();
  }

  static from(raw: unknown): DesignCodeInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new DesignCodeInput(
          f.uuid('item_id'),
          f.text('code', DesignCodeInput.CODE_MAX),
          f.optionalText('note', 300),
          f.optionalText('review_id', 36) === null ? null : f.uuid('review_id'),
        ),
    );
  }
}

/** room_design_api { type, member? }: Penpot 플러그인 API의 설명 */
export class DesignApiInput extends BaseRequest {
  private constructor(
    readonly type: string,
    readonly member: string | null,
  ) {
    super();
  }

  static from(raw: unknown): DesignApiInput {
    return BaseRequest.read(
      raw,
      (f) => new DesignApiInput(f.text('type', 100), f.optionalText('member', 100)),
    );
  }
}

/** room_design_keep { item_id, shape_id, title, note?, request_id? }: 사본의 보드 하나를 그림 버전으로 남긴다 (G3) */
export class DesignKeepInput extends BaseRequest {
  static readonly TITLE_MAX = 80;

  private constructor(
    readonly itemId: string,
    readonly shapeId: string,
    readonly title: string,
    readonly note: string,
    readonly requestId: string | null,
  ) {
    super();
  }

  static from(raw: unknown): DesignKeepInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new DesignKeepInput(
          f.uuid('item_id'),
          f.text('shape_id', 100),
          f.text('title', DesignKeepInput.TITLE_MAX).trim(),
          f.optionalText('note', 300)?.trim() ?? '',
          f.optionalRequestId('request_id'),
        ),
    );
  }
}

/** room_design_new { request_id, name }: 디자인 작업에 빈 Penpot 파일과 AI 사본을 만든다 (2026-12-07) */
export class DesignNewInput extends BaseRequest {
  static readonly NAME_MAX = 120;

  private constructor(
    readonly requestId: string,
    readonly name: string,
  ) {
    super();
  }

  static from(raw: unknown): DesignNewInput {
    return BaseRequest.read(
      raw,
      (f) => new DesignNewInput(f.requestId('request_id'), f.text('name', DesignNewInput.NAME_MAX)),
    );
  }
}
