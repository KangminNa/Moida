import { BaseRequest, type RequestFields } from '../../platform';

// 골든 질문 입력 (docs/검색.md 13c). 카드 id 목록은 UUID 모양까지 본다

/** 카드 id 목록 칸 (10개까지, UUID 모양) */
function cardIds(f: RequestFields, name: string): readonly string[] {
  const ids = f.optionalTextList(name, 10, 36) ?? [];
  if (ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))
    f.reject(name, '카드 id는 UUID 형식이어야 해요');
  return ids;
}

/** 관리자가 쓰는 골든 질문 (POST api/search/goldens { requestId, q, must, mustNot }) */
export class AddGoldenInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly q: string,
    readonly must: readonly string[],
    readonly mustNot: readonly string[],
  ) {
    super();
  }

  static from(raw: unknown): AddGoldenInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new AddGoldenInput(
          f.text('requestId', 200),
          f.text('q', 200),
          cardIds(f, 'must'),
          cardIds(f, 'mustNot'),
        ),
    );
  }
}

/** 제안 일의 골든 후보 (MCP propose_golden { run_id, q, must, must_not }) */
export class ProposeGoldenInput extends BaseRequest {
  private constructor(
    readonly runId: string,
    readonly q: string,
    readonly must: readonly string[],
    readonly mustNot: readonly string[],
  ) {
    super();
  }

  static from(raw: unknown): ProposeGoldenInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new ProposeGoldenInput(
          f.uuid('run_id'),
          f.text('q', 200),
          cardIds(f, 'must'),
          cardIds(f, 'must_not'),
        ),
    );
  }
}

/** 상태 (PATCH api/search/goldens/:id { status, version }) */
export class GoldenStatusInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly status: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): GoldenStatusInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new GoldenStatusInput(f.uuid('id'), f.text('status', 20), f.version()),
    );
  }
}
