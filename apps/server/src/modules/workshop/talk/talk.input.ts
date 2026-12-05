import { BaseRequest } from '../../platform';

// 회원의 대화 입력 (작업장 W3c, docs/작업장.md 14.3)

/** 말 하나 (POST api/rooms/:id/talk { requestId, text }) */
export class TalkInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly text: string,
  ) {
    super();
  }

  static from(raw: unknown): TalkInput {
    return BaseRequest.read(
      raw,
      (f) => new TalkInput(f.text('requestId', 100), f.text('text', 2000)),
    );
  }
}
