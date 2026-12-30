import { BaseRequest } from '../../platform';
import { SessionNotePolicy } from './session-note.policy';

/** PATCH api/session-notes/:id { requestId, version, text } 또는 { requestId, version, on } */
export class SessionNoteEditInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly version: number,
    /** 새 글. null이면 켜고 끄기만 */
    readonly text: string | null,
    readonly on: boolean,
  ) {
    super();
  }

  static from(raw: unknown): SessionNoteEditInput {
    return BaseRequest.read(raw, (f) => {
      const given = f.optionalText('text', SessionNotePolicy.NOTE_MAX);
      const text = given === null ? null : SessionNotePolicy.clean(given);
      if (text === '') f.reject('text', '비어 있어요');
      return new SessionNoteEditInput(
        f.requestId(),
        f.version(),
        text,
        text === null ? f.boolean('on') : true,
      );
    });
  }
}
