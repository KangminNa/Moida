import { BaseRequest } from '../../platform';

// 허브 권한의 입력 모양. 손 · 권한이 목록 안인지, 대상의 모양은 HubGrant가 본다 (422)

/** POST api/hubs/:id/grants { hand, target?, mode } (target을 비우면 그 손 전체) */
export class GrantInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly hand: string,
    readonly target: string,
    readonly mode: string,
  ) {
    super();
  }

  static from(hubId: string, raw: unknown): GrantInput {
    return BaseRequest.read({ ...(raw as object), hubId }, (f) => {
      return new GrantInput(
        f.uuid('hubId'),
        f.text('hand', 20),
        f.optionalText('target', 500) ?? '',
        f.text('mode', 10),
      );
    });
  }

  /** 앱의 grant.give: 허브는 연결에서 온다. 셸은 폴더를 고른 것만 받는다 (컴퓨터 전체의 셸은 웹에서) */
  static fromHub(hubId: string, raw: unknown): GrantInput {
    return BaseRequest.read({ ...(raw as object), hubId }, (f) => {
      const hand = f.text('hand', 20);
      const mode = f.text('mode', 10);
      const target = f.optionalText('target', 500) ?? '';
      if (hand !== 'desktop' && hand !== 'files' && hand !== 'shell')
        f.reject('hand', 'desktop · files · shell만 줄 수 있어요');
      // 드라이브의 맨 위(/ · C:\\)도 컴퓨터 전체다
      if (hand === 'shell' && /^([a-z]:)?[\\/\s]*$/i.test(target.trim()))
        f.reject('target', '폴더를 골라야 해요');
      if (mode !== 'write') f.reject('mode', 'write여야 해요');
      return new GrantInput(f.uuid('hubId'), hand, target, mode);
    });
  }
}

/** 권한 하나: 웹의 POST api/hub-grants/:id/revoke · restore, 허브의 grant.off { grantId } */
export class GrantIdInput extends BaseRequest {
  private constructor(readonly grantId: string) {
    super();
  }

  static from(grantId: string): GrantIdInput {
    return BaseRequest.read({ grantId }, (f) => new GrantIdInput(f.uuid('grantId')));
  }

  static fromHub(raw: unknown): GrantIdInput {
    return BaseRequest.read(raw, (f) => new GrantIdInput(f.uuid('grantId')));
  }
}

/** 앱의 grant.answer { grantId, ok }: 새 권한을 허용 · 거절 (5z-4장) */
export class GrantAnswerInput extends BaseRequest {
  private constructor(
    readonly grantId: string,
    readonly ok: boolean,
  ) {
    super();
  }

  static fromHub(raw: unknown): GrantAnswerInput {
    return BaseRequest.read(raw, (f) => new GrantAnswerInput(f.uuid('grantId'), f.boolean('ok')));
  }
}
