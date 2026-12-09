import { BaseRequest } from '../../platform';
import { Decision } from './decision';

/** MCP decision_note: 동작이 남기지 않는 판단 한 줄 (까닭 코드 · 설명 · 정한 것 · 버린 안) */
export class DecisionNoteInput extends BaseRequest {
  static readonly REJECTED_LINE_MAX = 500;

  private constructor(
    readonly code: string,
    readonly reason: string,
    readonly choice: Readonly<Record<string, unknown>>,
    readonly rejected: readonly string[],
  ) {
    super();
  }

  static from(raw: unknown): DecisionNoteInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new DecisionNoteInput(
          f.text('code', Decision.CODE_MAX),
          f.text('reason', Decision.REASON_MAX),
          f.optionalRecord('choice'),
          f.optionalTextList(
            'rejected',
            Decision.REJECTED_MAX,
            DecisionNoteInput.REJECTED_LINE_MAX,
          ) ?? [],
        ),
    );
  }
}

/** MCP decisions: 지난 판단 읽기. 종류 · 까닭 코드로 거르고 here면 지금 대화의 것만 */
export class DecisionListInput extends BaseRequest {
  static readonly LIMIT_MAX = 50;
  static readonly LIMIT_DEFAULT = 20;

  private constructor(
    readonly kind: string | null,
    readonly code: string | null,
    readonly here: boolean,
    readonly limit: number,
  ) {
    super();
  }

  static from(raw: unknown): DecisionListInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new DecisionListInput(
          f.optionalText('kind', 20),
          f.optionalText('code', Decision.CODE_MAX),
          (raw as { here?: unknown } | null)?.here === true,
          f.optionalInteger('limit', 1, DecisionListInput.LIMIT_MAX) ??
            DecisionListInput.LIMIT_DEFAULT,
        ),
    );
  }
}

/** MCP turn_stop: Moda가 요청을 지금 끝낸다 (까닭 코드 · 설명) */
export class TurnStopInput extends BaseRequest {
  private constructor(
    readonly code: string | null,
    readonly reason: string,
  ) {
    super();
  }

  static from(raw: unknown): TurnStopInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new TurnStopInput(
          f.optionalText('code', Decision.CODE_MAX),
          f.text('reason', Decision.REASON_MAX),
        ),
    );
  }
}
