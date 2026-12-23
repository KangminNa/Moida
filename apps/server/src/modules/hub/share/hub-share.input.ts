import { BaseRequest } from '../../platform';
import type { ShareTerms } from './hub-share';

// 허락의 입력 모양 (O5b). 손 · 권한이 목록 안인지, 기한이 맞는지는 HubShare가 본다 (422)

/** POST api/hubs/:id/shares { personId(관리자면 null), hand, target?, mode, until?(ISO, 없으면 거둘 때까지) } */
export class ShareInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly personId: string | null,
    readonly terms: ShareTerms,
  ) {
    super();
  }

  static from(hubId: string, raw: unknown): ShareInput {
    return BaseRequest.read({ ...(raw as object), hubId }, (f) => {
      const person = (raw as { personId?: unknown } | null)?.personId;
      return new ShareInput(f.uuid('hubId'), person === null ? null : f.uuid('personId'), {
        hand: f.text('hand', 20),
        target: f.optionalText('target', 500) ?? '',
        mode: f.text('mode', 10),
        until: f.optionalDate('until'),
      });
    });
  }
}

/** POST api/hub-shares/:id/revoke · 앱의 share.off { shareId } */
export class ShareIdInput extends BaseRequest {
  private constructor(readonly shareId: string) {
    super();
  }

  static from(shareId: string): ShareIdInput {
    return BaseRequest.read({ shareId }, (f) => new ShareIdInput(f.uuid('shareId')));
  }

  static fromHub(raw: unknown): ShareIdInput {
    return BaseRequest.read(raw, (f) => new ShareIdInput(f.uuid('shareId')));
  }
}
