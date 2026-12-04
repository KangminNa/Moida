import { BaseRequest } from '../../platform';

// 규칙 · 가중치 입력 (docs/검색.md 13.3). 모양만 보고, 종류마다의 값 모양은 RuleValues · Weights가 본다

/** 규칙 쓰기 (POST api/search/rules { requestId, kind, term, value }) */
export class AddRuleInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly kind: string,
    readonly term: string,
    readonly value: Readonly<Record<string, unknown>>,
  ) {
    super();
  }

  static from(raw: unknown): AddRuleInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new AddRuleInput(
          f.text('requestId', 200),
          f.text('kind', 20),
          f.text('term', 120),
          f.optionalRecord('value'),
        ),
    );
  }
}

/** 규칙 목록 (GET api/search/rules?kind=&status=) */
export class ListRulesInput extends BaseRequest {
  static readonly MAX = 500;

  private constructor(
    readonly kind: string | null,
    readonly status: string | null,
  ) {
    super();
  }

  static from(raw: unknown): ListRulesInput {
    return BaseRequest.read(
      raw,
      (f) => new ListRulesInput(f.optionalText('kind', 20), f.optionalText('status', 20)),
    );
  }
}

/** 규칙 상태 바꾸기 (PATCH api/search/rules/:id { status, version }) */
export class RuleStatusInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly status: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): RuleStatusInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new RuleStatusInput(f.uuid('id'), f.text('status', 20), f.version()),
    );
  }
}

/** 가중치 새 판 (POST api/search/weights { requestId, values }) */
export class AddWeightsInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly values: Readonly<Record<string, unknown>>,
  ) {
    super();
  }

  static from(raw: unknown): AddWeightsInput {
    return BaseRequest.read(
      raw,
      (f) => new AddWeightsInput(f.text('requestId', 200), f.optionalRecord('values')),
    );
  }
}
