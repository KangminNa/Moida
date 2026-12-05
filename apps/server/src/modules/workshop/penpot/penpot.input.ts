import { BaseRequest } from '../../platform';

/** 토큰 넣기 · 지우기 (PUT api/penpot-settings). 처음이면 version은 null */
export class PenpotTokenInput extends BaseRequest {
  private constructor(
    readonly token: string | null,
    readonly version: number | null,
  ) {
    super();
  }

  static from(body: unknown): PenpotTokenInput {
    return BaseRequest.read(body, (f) => {
      const token = f.optionalText('token', 2000);
      return new PenpotTokenInput(
        token === '' ? null : token,
        f.optionalInteger('version', 1, 2_147_483_647),
      );
    });
  }
}
