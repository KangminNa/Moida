import { BaseRequest, InvalidRequest } from '../../platform';
import type { NoteEndedHow } from '../session.tables';
import type { LeftFound } from './session-left.policy';
import { SessionLeftAskPolicy } from './session-left-ask.policy';

/** session_left_take {}: 서버 러너가 남은 일을 견줄 세션 하나를 꺼낸다 */
export class SessionLeftTakeInput extends BaseRequest {
  static fromTool(raw: unknown): SessionLeftTakeInput {
    return BaseRequest.read(raw, () => new SessionLeftTakeInput());
  }
}

/** session_left_answer { id, text | error }: 꺼낸 세션의 답 (모델의 글 그대로) */
export class SessionLeftAnswerInput extends BaseRequest {
  static readonly TEXT_MAX = 8000;
  private static readonly HOW = new Map<unknown, NoteEndedHow>([
    ['끝남', 'done'],
    ['없앰', 'gone'],
  ]);

  private constructor(
    readonly id: string,
    readonly text: string | null,
    readonly error: string | null,
  ) {
    super();
  }

  static fromTool(raw: unknown): SessionLeftAnswerInput {
    return BaseRequest.read(raw, (f) => {
      const input = new SessionLeftAnswerInput(
        f.uuid('id'),
        f.optionalText('text', SessionLeftAnswerInput.TEXT_MAX),
        f.optionalText('error', 300),
      );
      if ((input.text === null) === (input.error === null)) f.reject('text', 'text나 error 하나만');
      return input;
    });
  }

  /** 답 글의 JSON {"items":[{"k":"k1","is":"끝남","turn":3,"quote":"…"}]}에서 끝난 것만. 읽을 수 없는 글이면 InvalidRequest */
  get ends(): readonly LeftFound[] {
    return SessionLeftAnswerInput.parse(this.text ?? '');
  }

  static parse(text: string): readonly LeftFound[] {
    const start = text.indexOf('{');
    let raw: { items?: unknown } | null;
    try {
      raw = JSON.parse(start < 0 ? '' : text.slice(start, text.lastIndexOf('}') + 1));
    } catch {
      raw = null;
    }
    if (!Array.isArray(raw?.items))
      throw new InvalidRequest(new Map([['text', 'JSON 하나여야 해요']]));
    return raw.items
      .slice(0, SessionLeftAskPolicy.ITEMS)
      .flatMap((item) => SessionLeftAnswerInput.found(item) ?? []);
  }

  private static found(raw: unknown): LeftFound | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const { k, is, turn, quote } = raw as Record<string, unknown>;
    const at = typeof k === 'string' ? /^k([1-9]\d?)$/.exec(k) : null;
    const how = SessionLeftAnswerInput.HOW.get(is);
    if (!at || !how || !Number.isSafeInteger(turn) || typeof quote !== 'string') return null;
    return { at: Number(at[1]) - 1, how, turn: turn as number, quote };
  }
}
