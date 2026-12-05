import { BaseRequest } from '../../platform';
import { ISSUE_STATUS, type IssueStatus } from '../search.tables';
import { SubscribeInput } from '../subscription/subscription.input';

// 구독 메일 관리 입력 (docs/검색.md 13d). 관리자만

/** 회차 목록 ?status= (비우면 모두) */
export class IssueListInput extends BaseRequest {
  private constructor(readonly status: IssueStatus | null) {
    super();
  }

  static from(raw: unknown): IssueListInput {
    return BaseRequest.read(raw ?? {}, (f) =>
      f.optionalText('status', 20) === null
        ? new IssueListInput(null)
        : new IssueListInput(SubscribeInput.pick(f, 'status', ISSUE_STATUS)),
    );
  }
}

/** 회차 하나 */
export class IssueIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): IssueIdInput {
    return BaseRequest.read({ id }, (f) => new IssueIdInput(f.uuid('id')));
  }
}

/** 발행분 회차의 그림 링크 (작업장 W4c): GET api/letter-images/:token */
export class LetterImageInput extends BaseRequest {
  private constructor(readonly token: string) {
    super();
  }

  static from(token: string): LetterImageInput {
    return BaseRequest.read({ token }, (f) => new LetterImageInput(f.text('token', 120)));
  }
}
