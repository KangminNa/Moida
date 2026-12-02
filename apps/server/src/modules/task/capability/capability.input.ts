import { BaseRequest } from '../../platform';

const VERSION_MAX = 2_147_483_647;

/** 승인을 거치는 능력을 부를 때 함께 받는 칸 (mcp가 입력 모양에 더한다): 다시 보낼 때의 id · 관리자에게 남길 말 */
export class CapabilityAskInput extends BaseRequest {
  /** 능력의 입력에서 뺄 칸 (승인의 payload에 남기지 않는다) */
  static readonly FIELDS: readonly string[] = ['request_id', 'note'];

  private constructor(
    readonly requestId: string,
    readonly note: string | null,
    /** 능력의 입력 (위 두 칸을 뺀 것) */
    readonly input: Readonly<Record<string, unknown>>,
  ) {
    super();
  }

  static from(raw: unknown): CapabilityAskInput {
    const rest = Object.fromEntries(
      Object.entries((raw ?? {}) as Record<string, unknown>).filter(
        ([key]) => !CapabilityAskInput.FIELDS.includes(key),
      ),
    );
    return BaseRequest.read(
      raw,
      (f) => new CapabilityAskInput(f.text('request_id', 200), f.optionalText('note', 8000), rest),
    );
  }
}

/** task.approval.granted에서 능력을 실행할 때 읽는 칸 */
export class CapabilityGrantedInput extends BaseRequest {
  private constructor(
    readonly approvalId: string,
    readonly action: string,
    readonly decidedBy: string,
    readonly targetKind: string,
    readonly targetId: string,
    readonly targetVersion: number,
    /** 부를 때 남긴 입력. 서버가 올린 승인(글 공개 결과 카드 등)이면 null */
    readonly input: Readonly<Record<string, unknown>> | null,
    /** 승인에 실린 값 그대로 (대화의 앱 배포의 scope 등) */
    readonly payload: Readonly<Record<string, unknown>> | null,
  ) {
    super();
  }

  static from(data: Readonly<Record<string, unknown>>): CapabilityGrantedInput {
    const payload =
      typeof data.payload === 'object' && data.payload !== null && !Array.isArray(data.payload)
        ? (data.payload as Record<string, unknown>)
        : null;
    const input =
      payload && typeof payload.input === 'object' && payload.input !== null
        ? (payload.input as Record<string, unknown>)
        : null;
    return BaseRequest.read(
      data,
      (f) =>
        new CapabilityGrantedInput(
          f.uuid('approvalId'),
          f.text('action', 100),
          f.uuid('decidedBy'),
          f.text('targetKind', 40),
          f.text('targetId', 200),
          f.integer('targetVersion', 0, VERSION_MAX),
          input,
          payload,
        ),
    );
  }
}
