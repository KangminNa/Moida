import { type NoteKind as CardKind, PlanNotes } from '@moida/transcript';
import { BaseRequest, InvalidRequest } from '../../platform';
import type { NoteFound } from './session-note.policy';

/** 모델이 낸 것: 새 줄과 끝난 옛 줄의 자리 (c1이 0) */
export interface NoteAnswer {
  readonly lines: readonly NoteFound[];
  readonly ends: readonly number[];
}

/** session_note_take {}: 서버 러너가 결론을 뽑을 세션 하나를 꺼낸다 */
export class SessionNoteTakeInput extends BaseRequest {
  static fromTool(raw: unknown): SessionNoteTakeInput {
    return BaseRequest.read(raw, () => new SessionNoteTakeInput());
  }
}

/** session_note_answer { id, text | error }: 꺼낸 세션의 답 (모델의 글 그대로) */
export class SessionNoteAnswerInput extends BaseRequest {
  static readonly TEXT_MAX = 8000;
  static readonly LINES_MAX = 8;
  private static readonly ENDS_MAX = 20;
  private static readonly KINDS = new Map(
    Object.entries(PlanNotes.KIND).map(([kind, name]) => [name, kind as CardKind]),
  );

  private constructor(
    readonly id: string,
    readonly text: string | null,
    readonly error: string | null,
  ) {
    super();
  }

  static fromTool(raw: unknown): SessionNoteAnswerInput {
    return BaseRequest.read(raw, (f) => {
      const input = new SessionNoteAnswerInput(
        f.uuid('id'),
        f.optionalText('text', SessionNoteAnswerInput.TEXT_MAX),
        f.optionalText('error', 300),
      );
      if ((input.text === null) === (input.error === null)) f.reject('text', 'text나 error 하나만');
      return input;
    });
  }

  /** 답 글의 JSON {"lines":[…],"ends":[…]}. 모양이 틀린 줄은 버리고, 읽을 수 없는 글이면 InvalidRequest */
  get answer(): NoteAnswer {
    const text = this.text ?? '';
    const start = text.indexOf('{');
    let raw: { lines?: unknown; ends?: unknown } | null;
    try {
      raw = JSON.parse(start < 0 ? '' : text.slice(start, text.lastIndexOf('}') + 1));
    } catch {
      raw = null;
    }
    if (!Array.isArray(raw?.lines))
      throw new InvalidRequest(new Map([['text', 'JSON 하나여야 해요']]));
    const ends = Array.isArray(raw.ends) ? raw.ends : [];
    return {
      lines: raw.lines
        .flatMap((line) => SessionNoteAnswerInput.found(line) ?? [])
        .slice(0, SessionNoteAnswerInput.LINES_MAX),
      ends: ends.slice(0, SessionNoteAnswerInput.ENDS_MAX).flatMap((ref) => {
        const at = typeof ref === 'string' ? /^c([1-9]\d{0,2})$/.exec(ref) : null;
        return at ? [Number(at[1]) - 1] : [];
      }),
    };
  }

  private static found(raw: unknown): NoteFound | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const { kind, text, gone, turn } = raw as Record<string, unknown>;
    const known = typeof kind === 'string' ? SessionNoteAnswerInput.KINDS.get(kind.trim()) : null;
    if (!known || typeof text !== 'string' || !Number.isSafeInteger(turn)) return null;
    return { kind: known, text, gone: typeof gone === 'string' ? gone : '', turn: turn as number };
  }
}
