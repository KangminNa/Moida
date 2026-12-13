import { BaseRequest } from '../../platform';
import { FileShare } from './file-share';

// 파일 공유 링크 입력의 모양. 기간이 고를 수 있는 값인지는 FileShare.open이 본다 (422)

/** POST /api/drive/shares { requestId, fileId, days, revision? }. revision을 비우면 지금 버전. 같은 requestId는 처음 만든 링크 */
export class CreateFileShareInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly fileId: string,
    readonly days: number,
    readonly revision: number | null,
  ) {
    super();
  }

  static from(raw: unknown): CreateFileShareInput {
    const longest = Math.max(...FileShare.DAYS);
    return BaseRequest.read(
      raw,
      (f) =>
        new CreateFileShareInput(
          f.requestId(),
          f.uuid('fileId'),
          f.integer('days', 1, longest),
          f.optionalInteger('revision', 1, 2_147_483_647),
        ),
    );
  }
}

/** GET /api/drive/shares?fileId= (없으면 공간의 살아 있는 링크 전부) */
export class ListFileSharesInput extends BaseRequest {
  private constructor(readonly fileId: string | null) {
    super();
  }

  static from(raw: unknown): ListFileSharesInput {
    const query = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      query,
      (f) => new ListFileSharesInput(query.fileId === undefined ? null : f.uuid('fileId')),
    );
  }
}

/** POST /api/drive/shares/:id/end */
export class EndFileShareInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): EndFileShareInput {
    return BaseRequest.read({ id }, (f) => new EndFileShareInput(f.uuid('id')));
  }
}

/** GET /api/drive/shares/open/:token (웹의 /share/f/<토큰>) */
export class OpenFileShareInput extends BaseRequest {
  /** "<uuid>.<base64url HMAC>"보다 넉넉히 */
  private static readonly MAX = 120;

  private constructor(readonly token: string) {
    super();
  }

  static from(token: string): OpenFileShareInput {
    return BaseRequest.read(
      { token },
      (f) => new OpenFileShareInput(f.text('token', OpenFileShareInput.MAX)),
    );
  }
}
