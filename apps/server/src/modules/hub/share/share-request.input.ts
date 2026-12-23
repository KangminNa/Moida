import { BaseRequest, type RequestFields } from '../../platform';
import { ShareRequest, type ShareWish } from './share-request';

// 허락 요청의 입력 모양 (O5b). 손 · 권한 · 기간이 목록 안인지는 ShareRequest가 본다 (422)

/** POST api/hubs/:id/share-requests { hand, target?, mode, term?, reason } · hub_share_ask { hub_id, … } */
export class ShareAskInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly wish: ShareWish,
  ) {
    super();
  }

  static from(hubId: string, raw: unknown): ShareAskInput {
    return BaseRequest.read(
      { ...(raw as object), hubId },
      (f) => new ShareAskInput(f.uuid('hubId'), ShareAskInput.wishOf(f)),
    );
  }

  static fromTool(raw: unknown): ShareAskInput {
    return BaseRequest.read(
      raw,
      (f) => new ShareAskInput(f.uuid('hub_id'), ShareAskInput.wishOf(f)),
    );
  }

  private static wishOf(f: RequestFields): ShareWish {
    return {
      hand: f.text('hand', 20),
      target: f.optionalText('target', 500) ?? '',
      mode: f.text('mode', 10),
      term: f.optionalText('term', 10) ?? 'today',
      reason: f.text('reason', ShareRequest.REASON_MAX),
    };
  }
}

/** POST api/share-requests/:id/send { term? } */
export class ShareSendInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly term: string | null,
  ) {
    super();
  }

  static from(requestId: string, raw: unknown): ShareSendInput {
    return BaseRequest.read(
      { ...(raw as object), requestId },
      (f) => new ShareSendInput(f.uuid('requestId'), f.optionalText('term', 10)),
    );
  }
}

/** POST api/share-requests/:id/allow { target, mode, until? }: 요청보다 좁게 허락할 수 있다. 손은 요청한 그대로 */
export class ShareAllowInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly target: string,
    readonly mode: string,
    readonly until: Date | null,
  ) {
    super();
  }

  static from(requestId: string, raw: unknown): ShareAllowInput {
    return BaseRequest.read(
      { ...(raw as object), requestId },
      (f) =>
        new ShareAllowInput(
          f.uuid('requestId'),
          f.optionalText('target', 500) ?? '',
          f.text('mode', 10),
          f.optionalDate('until'),
        ),
    );
  }
}

/** POST api/share-requests/:id/deny · GET api/share-requests?chat=<대화 id> */
export class ShareRequestIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: unknown): ShareRequestIdInput {
    return BaseRequest.read({ id }, (f) => new ShareRequestIdInput(f.uuid('id')));
  }
}
