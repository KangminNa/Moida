import { BaseRequest, ValueList } from '../../platform';
import { PUBLISH_STATE } from '../workshop.tables';

// 발행 계획 입력 (작업장 W4c, docs/작업장.md 15.3)

/** 계획 올리기: 사람(POST api/rooms/:id/publishes)과 MCP room_publish가 같은 모양으로 넘긴다 */
export class PublishInput extends BaseRequest {
  private constructor(
    /** 같은 값은 한 번만 (MCP는 비울 수 있다) */
    readonly requestId: string | null,
    /** 보낼 버전 (사람) */
    readonly itemVersionId: string | null,
    /** 보낼 결과물 · 버전 번호 (MCP, 번호가 없으면 마지막 버전) */
    readonly itemId: string | null,
    readonly versionN: number | null,
    readonly subject: string,
    readonly intro: string,
    /** 관리자만: 미리 고른 곳 */
    readonly place: string | null,
  ) {
    super();
  }

  /** POST api/rooms/:id/publishes { requestId, itemVersionId, subject, intro?, place? } */
  static from(raw: unknown): PublishInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new PublishInput(
          f.text('requestId', 100),
          f.uuid('itemVersionId'),
          null,
          null,
          f.text('subject', 120),
          f.optionalText('intro', 1000) ?? '',
          f.optionalText('place', 700),
        ),
    );
  }

  /** MCP room_publish { request_id?, item_id, version_n?, subject, intro? } (보낼 곳은 관리자가 정한다) */
  static fromTool(raw: unknown): PublishInput {
    return BaseRequest.read(raw, (f) => {
      const n = f.optionalInteger('version_n', 1, 100_000);
      return new PublishInput(
        f.optionalText('request_id', 100),
        null,
        f.uuid('item_id'),
        n,
        f.text('subject', 120),
        f.optionalText('intro', 1000) ?? '',
        null,
      );
    });
  }
}

/** 관리자가 정하기 (POST api/publishes/:id/approve · reject { version, place?, note? }) */
export class PublishDecideInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly approve: boolean,
    readonly place: string | null,
    readonly note: string | null,
  ) {
    super();
  }

  static from(id: string, raw: unknown, approve: boolean): PublishDecideInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) =>
        new PublishDecideInput(
          f.uuid('id'),
          f.version(),
          approve,
          approve ? f.optionalText('place', 700) : null,
          f.optionalText('note', 1000),
        ),
    );
  }
}

/** 목록 거르기 (GET api/publishes?state=pending) */
export class PublishListInput extends BaseRequest {
  private constructor(readonly state: string | null) {
    super();
  }

  static from(raw: unknown): PublishListInput {
    return BaseRequest.read(raw ?? {}, (f) => {
      const state = f.optionalText('state', 20);
      if (state !== null && !ValueList.has(PUBLISH_STATE, state))
        f.reject('state', `${PUBLISH_STATE.join(' · ')} 중 하나여야 해요`);
      return new PublishListInput(state);
    });
  }
}
