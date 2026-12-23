import { BaseRequest } from '../../platform';

/** GET /api/hubs/:id/check-command?dir= */
export class CheckCommandInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly dir: string,
  ) {
    super();
  }

  static from(id: string, query: unknown): CheckCommandInput {
    return BaseRequest.read(
      { ...(query as object), id },
      (f) => new CheckCommandInput(f.uuid('id'), f.text('dir', 500)),
    );
  }
}

/** PUT /api/hubs/:id/check-command { dir, prepare, test, version }. version은 읽은 것 (아직 없으면 0) */
export class CheckCommandSaveInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly dir: string,
    readonly prepare: string,
    readonly test: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): CheckCommandSaveInput {
    return BaseRequest.read(
      { ...((raw ?? {}) as object), id },
      (f) =>
        new CheckCommandSaveInput(
          f.uuid('id'),
          f.text('dir', 500),
          f.optionalText('prepare', 300) ?? '',
          f.optionalText('test', 300) ?? '',
          f.integer('version', 0, 2_147_483_647),
        ),
    );
  }
}
