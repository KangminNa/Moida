import { BaseRequest, InvalidRequest } from '../../platform';
import { CommandSaveInput } from './command.input';

// 명령 큐의 입력 (T8b 2026-12-18, docs/허브.md 5e장). 서버 러너가 hub_command_take로 꺼내고
// 모델의 답 글 그대로 hub_command_tidy_answer로 돌려준다. 답 글의 모양은 여기서 읽고, 규칙은 명령 엔티티가 본다

/** hub_command_take { } */
export class CommandTakeInput extends BaseRequest {
  static fromTool(raw: unknown): CommandTakeInput {
    return BaseRequest.read(raw ?? {}, () => new CommandTakeInput());
  }
}

/** hub_command_tidy_answer { id, text?, error? } */
export class CommandTidyAnswerInput extends BaseRequest {
  static readonly TEXT_MAX = 32_000;

  private constructor(
    readonly id: string,
    readonly text: string | null,
    readonly error: string | null,
  ) {
    super();
  }

  static fromTool(raw: unknown): CommandTidyAnswerInput {
    return BaseRequest.read(raw, (f) => {
      const input = new CommandTidyAnswerInput(
        f.uuid('id'),
        f.optionalText('text', CommandTidyAnswerInput.TEXT_MAX),
        f.optionalText('error', 300),
      );
      if ((input.text === null) === (input.error === null)) f.reject('text', 'text나 error 하나만');
      return input;
    });
  }

  /**
   * 모델의 답을 읽는다: {"action":"skip","note"} 또는 {"action":"save","note",name,summary,params,hands?,systems?,template}.
   * save의 근거는 꺼낸 스크립트로 서버가 채운다. 모양이 틀리면 InvalidRequest (서비스가 skipped로 남긴다)
   */
  decide(scriptId: string): { save: CommandSaveInput | null; note: string } {
    if (this.error !== null) return { save: null, note: `풀지 못함: ${this.error}` };
    const body = CommandTidyAnswerInput.jsonOf(this.text ?? '');
    const note = typeof body.note === 'string' ? body.note.slice(0, 500) : '';
    if (body.action === 'skip') return { save: null, note: note || '남기지 않음' };
    if (body.action !== 'save')
      throw new InvalidRequest(new Map([['action', 'save나 skip이에요']]));
    const save = BaseRequest.read({ ...body, from_script_id: scriptId, note }, (f) =>
      CommandSaveInput.parse(f),
    );
    return { save, note };
  }

  /** 답 글 안의 JSON 하나 (앞뒤 글 · 코드 울타리는 버린다) */
  private static jsonOf(text: string): Record<string, unknown> {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    try {
      const parsed: unknown = JSON.parse(start < 0 ? '' : text.slice(start, end + 1));
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed))
        return parsed as Record<string, unknown>;
    } catch {
      // 아래에서 막는다
    }
    throw new InvalidRequest(new Map([['text', 'JSON 하나여야 해요']]));
  }
}
