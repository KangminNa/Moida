import { BaseRequest } from '../../platform';

/** GET /api/hubs/:id/folders: 폴더를 고를 컴퓨터 */
export class HubFoldersInput extends BaseRequest {
  private constructor(readonly hubId: string) {
    super();
  }

  static from(id: string): HubFoldersInput {
    return BaseRequest.read({ id }, (f) => new HubFoldersInput(f.uuid('id')));
  }
}
