import { BaseRequest, type RequestFields } from '../../platform';

// 카드 입력 (docs/검색.md 13.3). 모양만 보고, 칸의 뜻(키 · 날짜 · 연락처)은 Card가 본다.
// REST는 camelCase, MCP 도구(save_card)는 snake_case로 같은 칸을 받는다

/** 카드 넣기 (POST api/cards · MCP save_card) */
export class SaveCardInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly kind: string,
    readonly category: string,
    readonly title: string,
    readonly line: string,
    readonly facts: Readonly<Record<string, unknown>>,
    readonly region: string | null,
    readonly startsOn: string | null,
    readonly endsOn: string | null,
    readonly topics: readonly string[],
    readonly quote: string,
    readonly url: string,
    readonly sourceName: string,
    readonly license: string,
    readonly visibility: string | null,
    readonly fetchedAt: Date | null,
    readonly expiresAt: Date | null,
    readonly replaces: string | null,
  ) {
    super();
  }

  /** REST 본문 (camelCase) */
  static from(raw: unknown): SaveCardInput {
    return BaseRequest.read(raw, (f) => SaveCardInput.fields(f, (name) => name));
  }

  /** MCP 도구 입력 (snake_case) */
  static fromTool(raw: unknown): SaveCardInput {
    return BaseRequest.read(raw, (f) =>
      SaveCardInput.fields(f, (name) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)),
    );
  }

  private static fields(f: RequestFields, key: (name: string) => string): SaveCardInput {
    const replaces = f.optionalText(key('replaces'), 36) === null ? null : f.uuid(key('replaces'));
    return new SaveCardInput(
      f.text(key('requestId'), 200),
      f.text('kind', 20),
      f.text('category', 60),
      f.text('title', 400),
      f.text('line', 400),
      f.optionalRecord('facts'),
      f.optionalText('region', 10),
      f.optionalText(key('startsOn'), 10),
      f.optionalText(key('endsOn'), 10),
      f.optionalTextList('topics', 12, 60) ?? [],
      f.optionalText('quote', 600) ?? '',
      f.text('url', 2000),
      f.text(key('sourceName'), 200),
      f.optionalText('license', 60) ?? '',
      f.optionalText('visibility', 10),
      f.optionalDate(key('fetchedAt')),
      f.optionalDate(key('expiresAt')),
      replaces,
    );
  }
}

/** 콘솔의 카드 목록 (GET api/cards?q=&category=&cursor=) */
export class ListCardsInput extends BaseRequest {
  static readonly PAGE = 50;

  private constructor(
    readonly q: string | null,
    readonly category: string | null,
    readonly before: string | null,
  ) {
    super();
  }

  static from(raw: unknown): ListCardsInput {
    return BaseRequest.read(raw, (f) => {
      const cursor = f.optionalText('cursor', 36) === null ? null : f.uuid('cursor');
      return new ListCardsInput(
        f.optionalText('q', 100)?.trim().toLowerCase() || null,
        f.optionalText('category', 30),
        cursor,
      );
    });
  }
}

/** 카드의 공개 여부 바꾸기 (POST api/cards/:id/visibility { visibility, version }) */
export class CardVisibilityInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly visibility: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): CardVisibilityInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new CardVisibilityInput(f.uuid('id'), f.text('visibility', 10), f.version()),
    );
  }
}

/** 카드 하나 (GET api/cards/:id) */
export class CardIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): CardIdInput {
    return BaseRequest.read({ id }, (f) => new CardIdInput(f.uuid('id')));
  }
}
