import { BaseRequest } from '../../platform';

// 같이 쓰기의 저장 (docs/작업장.md 13.1): CollabHub가 넘긴 상태와 문서의 meta 칸.
// meta.baseN은 화면이 적은 출발 판 번호다. 없거나 틀리면 앞의 값을 그대로 둔다 (상태는 버리지 않는다)
export class ItemDraftInput extends BaseRequest {
  private static readonly N_MAX = 2_147_483_647;

  private constructor(
    readonly itemId: string,
    readonly state: Uint8Array,
    readonly baseN: number | null,
  ) {
    super();
  }

  static from(
    itemId: string,
    state: Uint8Array,
    meta: Readonly<Record<string, unknown>>,
  ): ItemDraftInput {
    const id = BaseRequest.read({ itemId }, (f) => f.uuid('itemId'));
    const n = meta.baseN;
    const baseN =
      typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= ItemDraftInput.N_MAX
        ? n
        : null;
    return new ItemDraftInput(id, state, baseN);
  }
}
