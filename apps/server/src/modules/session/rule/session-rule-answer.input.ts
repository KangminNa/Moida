import { BaseRequest, InvalidRequest } from '../../platform';
import { SessionRulePolicy } from './session-rule.policy';

/** 모델이 뽑은 것 하나: 새 규칙 · 있던 규칙과 같음 · 있던 규칙을 뒤집음 */
export type RuleFound =
  | { readonly rule: string; readonly mine: boolean; readonly always: boolean; from: number[] }
  | { readonly same: number; from: number[] }
  | { readonly ends: number; from: number[] };

/** session_rule_take {}: 서버 러너가 규칙을 뽑을 세션 하나를 꺼낸다 */
export class SessionRuleTakeInput extends BaseRequest {
  static fromTool(raw: unknown): SessionRuleTakeInput {
    return BaseRequest.read(raw, () => new SessionRuleTakeInput());
  }
}

/** session_rule_answer { id, text | error }: 꺼낸 세션의 답 (모델의 글 그대로) */
export class SessionRuleAnswerInput extends BaseRequest {
  static readonly TEXT_MAX = 8000;
  private static readonly ITEMS_MAX = 10;
  private static readonly FROM_MAX = 5;

  private constructor(
    readonly id: string,
    readonly text: string | null,
    readonly error: string | null,
  ) {
    super();
  }

  static fromTool(raw: unknown): SessionRuleAnswerInput {
    return BaseRequest.read(raw, (f) => {
      const input = new SessionRuleAnswerInput(
        f.uuid('id'),
        f.optionalText('text', SessionRuleAnswerInput.TEXT_MAX),
        f.optionalText('error', 300),
      );
      if ((input.text === null) === (input.error === null)) f.reject('text', 'text나 error 하나만');
      return input;
    });
  }

  /** 답 글의 JSON {"items":[…]}. 모양이 틀린 항목은 버리고, 읽을 수 없는 글이면 InvalidRequest */
  get items(): readonly RuleFound[] {
    const text = this.text ?? '';
    const start = text.indexOf('{');
    let items: unknown;
    try {
      items = JSON.parse(start < 0 ? '' : text.slice(start, text.lastIndexOf('}') + 1)).items;
    } catch {
      items = null;
    }
    if (!Array.isArray(items)) throw new InvalidRequest(new Map([['text', 'JSON 하나여야 해요']]));
    return items
      .slice(0, SessionRuleAnswerInput.ITEMS_MAX)
      .flatMap((item) => SessionRuleAnswerInput.found(item) ?? []);
  }

  private static found(raw: unknown): RuleFound | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const item = raw as Record<string, unknown>;
    const from = (Array.isArray(item.from) ? item.from : [])
      .filter((n): n is number => Number.isSafeInteger(n) && (n as number) > 0)
      .slice(0, SessionRuleAnswerInput.FROM_MAX);
    if (from.length === 0) return null;
    const ref = (value: unknown) => {
      const at = typeof value === 'string' ? /^r([1-9]\d{0,2})$/.exec(value) : null;
      return at ? Number(at[1]) - 1 : null;
    };
    const same = ref(item.same);
    if (same !== null) return { same, from };
    const ends = ref(item.ends);
    if (ends !== null) return { ends, from };
    if (typeof item.rule !== 'string') return null;
    const rule = SessionRulePolicy.clean(item.rule);
    if (!rule || rule.length > SessionRulePolicy.RULE_MAX) return null;
    return { rule, mine: item.scope !== 'repo', always: item.always === true, from };
  }
}
