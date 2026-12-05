import { BaseRequest } from '../../platform';

// 작업 기억 입력 (작업장 W3a, docs/작업장.md 14.1)

/** 관리자의 새 줄 (POST api/rooms/:id/brief { requestId, section, body }) */
export class BriefAddInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly section: string,
    readonly body: string,
  ) {
    super();
  }

  static from(raw: unknown): BriefAddInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new BriefAddInput(f.text('requestId', 200), f.text('section', 20), f.text('body', 600)),
    );
  }
}

/** 제안 정하기 (POST api/brief-lines/:id/proposal { version, accept }) */
export class BriefSettleInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly accept: boolean,
  ) {
    super();
  }

  static from(id: string, raw: unknown): BriefSettleInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new BriefSettleInput(f.uuid('id'), f.version(), f.boolean('accept')),
    );
  }
}

/** 에이전트의 기억 쓰기 (MCP room_brief { request_id, add?, end? }) */
export class BriefWorkInput extends BaseRequest {
  static readonly ADD_MAX = 12;
  static readonly END_MAX = 12;

  private constructor(
    readonly requestId: string,
    readonly add: readonly { section: string; body: string }[],
    readonly end: readonly { id: string; reason: string | null }[],
  ) {
    super();
  }

  static fromTool(raw: unknown): BriefWorkInput {
    return BaseRequest.read(raw, (f) => {
      const body = (raw ?? {}) as Record<string, unknown>;
      const add =
        body.add === undefined
          ? []
          : f.nestedList('add', BriefWorkInput.ADD_MAX).map((a) => ({
              section: a.text('section', 20),
              body: a.text('body', 600),
            }));
      const end =
        body.end === undefined
          ? []
          : f.nestedList('end', BriefWorkInput.END_MAX).map((e) => ({
              id: e.uuid('id'),
              reason: e.optionalText('reason', 600),
            }));
      if (add.length === 0 && end.length === 0) f.reject('add', 'add나 end 중 하나는 있어야 해요');
      return new BriefWorkInput(f.text('request_id', 200), add, end);
    });
  }
}
