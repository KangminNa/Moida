import { BaseRequest } from '../../platform';

const DIR_MAX = 600;
const PATH_MAX = 4096;

/** GET /api/hubs/:id/ship?dir= · POST /api/hubs/:id/push { dir } */
export class CodeShipInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly dir: string,
  ) {
    super();
  }

  static from(id: string, raw: unknown): CodeShipInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new CodeShipInput(f.uuid('id'), f.text('dir', DIR_MAX)),
    );
  }
}

/** POST /api/hubs/:id/commit { dir, message, paths }: 고른 파일만 커밋 하나로 */
export class CodeCommitInput extends BaseRequest {
  private static readonly PATHS_MAX = 500;
  private static readonly MESSAGE_MAX = 5000;

  private constructor(
    readonly hubId: string,
    readonly dir: string,
    readonly message: string,
    readonly paths: readonly string[],
  ) {
    super();
  }

  static from(id: string, raw: unknown): CodeCommitInput {
    return BaseRequest.read({ ...(raw as object), id }, (f) => {
      const paths = f.optionalTextList('paths', CodeCommitInput.PATHS_MAX, PATH_MAX) ?? [];
      if (paths.length === 0) f.reject('paths', '커밋할 파일을 골라 주세요');
      return new CodeCommitInput(
        f.uuid('id'),
        f.text('dir', DIR_MAX),
        f.text('message', CodeCommitInput.MESSAGE_MAX),
        paths,
      );
    });
  }
}
