import { BaseRequest } from '../../platform';

/** 관리자가 기록 한 줄을 쓴다 (POST api/profile/notes { requestId, block, body }) */
export class AddProfileNoteInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly block: string,
    readonly body: string,
  ) {
    super();
  }

  static from(raw: unknown): AddProfileNoteInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new AddProfileNoteInput(f.text('requestId', 200), f.text('block', 20), f.text('body', 600)),
    );
  }
}
