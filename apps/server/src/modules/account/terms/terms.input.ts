import { BaseRequest } from '../../platform';
import { Term } from './terms';

// 약관 입력 (docs/작업장.md 12.1): 관리자가 새 판을 쓴다 { requestId, kind, body }

/** 새 판 */
export class AddTermInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly kind: string,
    readonly body: string,
  ) {
    super();
  }

  static from(raw: unknown): AddTermInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new AddTermInput(
          f.uuid('requestId'),
          f.text('kind', 20),
          f.text('body', Term.BODY_MAX + 1000),
        ),
    );
  }
}
