import { BaseRequest } from '../../platform';

// 같이 쓰기의 저장 (파일 D2): CollabHub가 넘긴 상태와 문서의 meta 칸.
// meta.baseN은 화면이 적은 출발 판 번호다. 없거나 틀리면 앞의 값을 그대로 둔다 (상태는 버리지 않는다)
export class DocDraftInput extends BaseRequest {
  private static readonly N_MAX = 2_147_483_647;

  private constructor(
    readonly fileId: string,
    readonly state: Uint8Array,
    readonly baseRevision: number | null,
  ) {
    super();
  }

  static from(
    fileId: string,
    state: Uint8Array,
    meta: Readonly<Record<string, unknown>>,
  ): DocDraftInput {
    const id = BaseRequest.read({ fileId }, (f) => f.uuid('fileId'));
    const n = meta.baseN;
    const base =
      typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= DocDraftInput.N_MAX ? n : null;
    return new DocDraftInput(id, state, base);
  }
}
