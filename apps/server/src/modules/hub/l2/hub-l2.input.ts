import { BaseRequest } from '../../platform';

/** 허브의 l2.ask { ask } (T2 2026-12-18): 허브 l2.ts의 L2Ask 그대로. 서버는 읽지 않고 서버 러너에게 글로 넘긴다 */
export class HubL2AskInput extends BaseRequest {
  static readonly BYTES_MAX = 16_000;

  private constructor(readonly ask: string) {
    super();
  }

  static from(raw: unknown): HubL2AskInput {
    return BaseRequest.read(raw, (f) => {
      const ask = JSON.stringify(f.optionalRecord('ask'));
      if (ask === '{}') f.reject('ask', '물음이 비었어요');
      if (Buffer.byteLength(ask) > HubL2AskInput.BYTES_MAX)
        f.reject('ask', `${HubL2AskInput.BYTES_MAX}바이트 이하여야 해요`);
      return new HubL2AskInput(ask);
    });
  }
}

/** MCP hub_l2_take { wait_seconds?, limit? } */
export class HubL2TakeInput extends BaseRequest {
  private constructor(
    readonly waitSeconds: number,
    readonly limit: number,
  ) {
    super();
  }

  static from(raw: unknown): HubL2TakeInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new HubL2TakeInput(
          f.optionalInteger('wait_seconds', 0, 25) ?? 20,
          f.optionalInteger('limit', 1, 8) ?? 3,
        ),
    );
  }
}

/** MCP hub_l2_answer { id, text | error } */
export class HubL2AnswerInput extends BaseRequest {
  static readonly TEXT_MAX = 8_000;

  private constructor(
    readonly id: string,
    readonly body: { text: string } | { error: string },
  ) {
    super();
  }

  static from(raw: unknown): HubL2AnswerInput {
    return BaseRequest.read(raw, (f) => {
      const id = f.uuid('id');
      const text = f.optionalText('text', HubL2AnswerInput.TEXT_MAX);
      const error = f.optionalText('error', 300);
      if (text === null && error === null) f.reject('text', 'text나 error가 있어야 해요');
      return new HubL2AnswerInput(id, text !== null ? { text } : { error: error ?? '' });
    });
  }
}
