import { BaseRequest } from '../../platform';

/** GET /api/hubs/:id/folders?repo=: 폴더를 고를 컴퓨터, 이어받을 저장소의 주소(호스트/이름, O5c) */
export class HubFoldersInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly repo: string | null,
  ) {
    super();
  }

  static from(id: string, query: unknown = null): HubFoldersInput {
    return BaseRequest.read(
      { ...(query as object | null), id },
      (f) => new HubFoldersInput(f.uuid('id'), f.optionalText('repo', 500)),
    );
  }
}
