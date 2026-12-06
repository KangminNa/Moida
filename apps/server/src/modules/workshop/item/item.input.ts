import { BaseRequest, type RequestFields } from '../../platform';

// 결과물 입력 (docs/작업장.md 12.4 · 12.5). 주인 · 회원이 같은 모양을 보낸다. 권한 · 종류의 뜻은 RoomSeat · Item이 본다

/** 새 글 { requestId, title, body } (블로그 작업) */
export class PostInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly title: string,
    readonly body: string,
  ) {
    super();
  }

  static from(raw: unknown): PostInput {
    return BaseRequest.read(
      raw,
      (f) => new PostInput(f.uuid('requestId'), f.text('title', 120), f.text('body', 200_000)),
    );
  }
}

/** 링크 칸 { kind, url, state? } 읽기 (모양만, 뜻은 ItemLink) */
class LinkFields {
  static optional(
    f: RequestFields,
    raw: unknown,
    name: string,
  ): { kind: string; url: string; state: string | null } | null {
    const value = (raw as Record<string, unknown> | null)?.[name];
    if (value === undefined || value === null) return null;
    const inner = f.nested(name);
    return {
      kind: inner.text('kind', 20),
      url: inner.text('url', 2000),
      state: inner.optionalText('state', 20),
    };
  }
}

/** 링크 결과물 { requestId, title, kind, url, state?, itemId?, note? } (C, 코드 작업). itemId가 있으면 그 링크의 새 판 */
export class LinkInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly title: string | null,
    readonly itemId: string | null,
    readonly link: { kind: string; url: string; state: string | null },
    readonly note: string,
  ) {
    super();
  }

  static from(raw: unknown): LinkInput {
    return BaseRequest.read(raw, (f) => {
      const itemId = f.optionalText('itemId', 36) === null ? null : f.uuid('itemId');
      const title = f.optionalText('title', 120);
      if (itemId === null && title === null) f.reject('title', '새 링크에는 제목이 있어야 해요');
      return new LinkInput(
        f.uuid('requestId'),
        title,
        itemId,
        {
          kind: f.text('kind', 20),
          url: f.text('url', 2000),
          state: f.optionalText('state', 20),
        },
        f.optionalText('note', 300) ?? '',
      );
    });
  }
}

/** 글의 새 판 { version, body, title?, note? } (version은 본 결과물의 판) */
export class WriteInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly body: string,
    readonly title: string | null,
    readonly note: string,
  ) {
    super();
  }

  static from(id: string, raw: unknown): WriteInput {
    return BaseRequest.read({ ...(raw as object), id }, (f) => {
      return new WriteInput(
        f.uuid('id'),
        f.version(),
        f.text('body', 200_000),
        f.optionalText('title', 120),
        f.optionalText('note', 300) ?? '',
      );
    });
  }
}

/** 파일 올리기 ?name=<이름>[&itemId=<결과물>][&note=] (본문은 파일 그대로). itemId가 있으면 그 결과물의 새 판 */
export class UploadInput extends BaseRequest {
  private constructor(
    readonly name: string,
    readonly itemId: string | null,
    readonly note: string,
  ) {
    super();
  }

  static from(query: unknown): UploadInput {
    return BaseRequest.read(query, (f) => {
      const itemId = f.optionalText('itemId', 36) === null ? null : f.uuid('itemId');
      return new UploadInput(f.text('name', 120), itemId, f.optionalText('note', 300) ?? '');
    });
  }
}

/** 내 결과물 가져오기 { requestId, outputId, itemId? } (주인만) */
export class FromOutputInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly outputId: string,
    readonly itemId: string | null,
  ) {
    super();
  }

  static from(raw: unknown): FromOutputInput {
    return BaseRequest.read(raw, (f) => {
      const itemId = f.optionalText('itemId', 36) === null ? null : f.uuid('itemId');
      return new FromOutputInput(f.uuid('requestId'), f.uuid('outputId'), itemId);
    });
  }
}

/** 판의 파일 ?view=1 (격리해서 열기 · 바로 보기) */
export class VersionFileInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly view: boolean,
    /** Penpot 판의 .penpot 묶음 (part=source, W2d) */
    readonly source: boolean,
    /** 카드뉴스의 장 번호 (page=N, W4b) */
    readonly page: number | null,
  ) {
    super();
  }

  static from(id: string, query: unknown): VersionFileInput {
    const q = query as Record<string, unknown> | null;
    const view = q?.view === '1';
    const source = q?.part === 'source';
    const page = q?.page === undefined ? null : Number(q.page);
    return BaseRequest.read({ id }, (f) => {
      if (page !== null && !(Number.isInteger(page) && page >= 1 && page <= 20))
        f.reject('page', '1~20의 장 번호여야 해요');
      return new VersionFileInput(f.uuid('id'), view, source, page);
    });
  }
}

/** Penpot 파일 가져오기 (POST api/rooms/:id/penpot/import, W2d) */
export class PenpotImportInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly fileId: string,
    readonly note: string,
  ) {
    super();
  }

  static from(body: unknown): PenpotImportInput {
    return BaseRequest.read(
      body,
      (f) =>
        new PenpotImportInput(
          f.uuid('requestId'),
          f.uuid('fileId'),
          f.optionalText('note', 300) ?? '',
        ),
    );
  }
}

/** AI 사본을 본 파일로 적용 (POST api/room-items/:id/penpot/apply, K2c) */
export class PenpotApplyInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly requestId: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, body: unknown): PenpotApplyInput {
    return BaseRequest.read(
      { ...(body as object), id },
      (f) => new PenpotApplyInput(f.uuid('id'), f.uuid('requestId'), f.version()),
    );
  }
}

/** 결과물 · 판 · 댓글의 id (경로) */
export class ItemIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): ItemIdInput {
    return BaseRequest.read({ id }, (f) => new ItemIdInput(f.uuid('id')));
  }
}

/**
 * MCP room_put { request_id?, item_id?, title?, body? | output_id?, note?, review_id? } (에이전트, W1b-3).
 * 글(body)이나 이 일이 낸 결과물(output_id) 하나. item_id가 있으면 그 결과물의 새 판, 없으면 새 결과물 (글은 title이 있어야)
 */
export class PutInput extends BaseRequest {
  private constructor(
    readonly requestId: string | null,
    readonly itemId: string | null,
    readonly title: string | null,
    readonly body: string | null,
    readonly outputId: string | null,
    readonly note: string,
    /** 검토 에이전트의 교정이면 그 검토 (W3e-2): 이미 있는 글의 제안으로만 */
    readonly reviewId: string | null,
    /** 코드 작업의 링크 (C): { kind, url, state? } */
    readonly link: { kind: string; url: string; state: string | null } | null,
  ) {
    super();
  }

  static from(raw: unknown): PutInput {
    return BaseRequest.read(raw, (f) => {
      const id = (key: string) => (f.optionalText(key, 36) === null ? null : f.uuid(key));
      const body = f.optionalText('body', 200_000);
      const outputId = id('output_id');
      const link = LinkFields.optional(f, raw, 'link');
      if ([body, outputId, link].filter((v) => v !== null).length !== 1)
        f.reject('body', 'body · output_id · link 중 하나만 보내요');
      const itemId = id('item_id');
      const title = f.optionalText('title', 120);
      if (itemId === null && (body !== null || link !== null) && title === null)
        f.reject('title', '새 글 · 링크에는 제목이 있어야 해요');
      const reviewId = id('review_id');
      if (reviewId !== null && (itemId === null || body === null))
        f.reject('review_id', '검토의 교정은 이미 있는 글(item_id)에 body로 보내요');
      return new PutInput(
        id('request_id'),
        itemId,
        title,
        body,
        outputId,
        f.optionalText('note', 300) ?? '',
        reviewId,
        link,
      );
    });
  }
}

/** MCP room { item_id? } (에이전트, W1b-3) */
export class RoomLookInput extends BaseRequest {
  private constructor(readonly itemId: string | null) {
    super();
  }

  static from(raw: unknown): RoomLookInput {
    return BaseRequest.read(
      raw,
      (f) => new RoomLookInput(f.optionalText('item_id', 36) === null ? null : f.uuid('item_id')),
    );
  }
}
