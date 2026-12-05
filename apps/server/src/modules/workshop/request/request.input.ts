import { BaseRequest, ValueList } from '../../platform';
import { ROOM_REQUEST_STATE } from '../workshop.tables';

// 요청 입력 (작업장 W3b, docs/작업장.md 14.2)

/** 회원의 새 요청 (POST api/rooms/:id/requests { requestId, body, itemVersionId? }) */
export class RequestInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly body: string,
    readonly itemVersionId: string | null,
  ) {
    super();
  }

  static from(raw: unknown): RequestInput {
    return BaseRequest.read(raw, (f) => {
      const versionId =
        f.optionalText('itemVersionId', 36) === null ? null : f.uuid('itemVersionId');
      return new RequestInput(f.text('requestId', 100), f.text('body', 2000), versionId);
    });
  }
}

/** 관리자가 정하기 (POST api/room-requests/:id/approve · reject { version, note? }) */
export class RequestDecideInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly approve: boolean,
    readonly note: string | null,
  ) {
    super();
  }

  static from(id: string, raw: unknown, approve: boolean): RequestDecideInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) =>
        new RequestDecideInput(f.uuid('id'), f.version(), approve, f.optionalText('note', 1000)),
    );
  }
}

/** 목록 거르기 (GET api/room-requests?state=pending&roomId=) */
export class RequestListInput extends BaseRequest {
  private constructor(
    readonly state: string | null,
    readonly roomId: string | null,
  ) {
    super();
  }

  static from(raw: unknown): RequestListInput {
    return BaseRequest.read(raw, (f) => {
      const roomId = f.optionalText('roomId', 36) === null ? null : f.uuid('roomId');
      const state = f.optionalText('state', 20);
      if (state !== null && !ValueList.has(ROOM_REQUEST_STATE, state))
        f.reject('state', `${ROOM_REQUEST_STATE.join(' · ')} 중 하나여야 해요`);
      return new RequestListInput(state, roomId);
    });
  }
}
