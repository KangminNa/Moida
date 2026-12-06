import { BaseRequest } from '../../platform';

// 제안 닫기 입력 (docs/작업장.md 14.5, W3e-1)

/** 닫기 { version, accepted, dropped }: 받은 · 버린 문단 수 */
export class CloseSuggestionInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly accepted: number,
    readonly dropped: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): CloseSuggestionInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) =>
        new CloseSuggestionInput(
          f.uuid('id'),
          f.version(),
          f.integer('accepted', 0, 10_000),
          f.integer('dropped', 0, 10_000),
        ),
    );
  }
}

/** 모두 받기 { version } (K2b): 본 제안의 version */
export class AcceptSuggestionInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): AcceptSuggestionInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new AcceptSuggestionInput(f.uuid('id'), f.version()),
    );
  }
}
