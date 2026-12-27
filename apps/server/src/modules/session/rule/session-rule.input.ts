import { BaseRequest } from '../../platform';
import { SessionRulePolicy } from './session-rule.policy';

/** MCP session_rules { repo?, cwd? }: 이 자리에서 지킬 규칙 */
export class SessionRulesInput extends BaseRequest {
  static readonly REPO_MAX = 200;
  static readonly CWD_MAX = 500;

  private constructor(
    readonly repo: string | null,
    readonly cwd: string | null,
  ) {
    super();
  }

  static fromTool(raw: unknown): SessionRulesInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new SessionRulesInput(
          f.optionalText('repo', SessionRulesInput.REPO_MAX),
          f.optionalText('cwd', SessionRulesInput.CWD_MAX),
        ),
    );
  }
}

/** PATCH api/session-rules/:id { requestId, version, rule } 또는 { requestId, version, on } */
export class SessionRuleEditInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly version: number,
    /** 새 글. null이면 켜고 끄기만 */
    readonly rule: string | null,
    readonly on: boolean,
  ) {
    super();
  }

  static from(raw: unknown): SessionRuleEditInput {
    return BaseRequest.read(raw, (f) => {
      const text = f.optionalText('rule', SessionRulePolicy.RULE_MAX);
      const rule = text === null ? null : SessionRulePolicy.clean(text);
      if (rule === '') f.reject('rule', '비어 있어요');
      return new SessionRuleEditInput(
        f.requestId(),
        f.version(),
        rule,
        rule === null ? f.boolean('on') : true,
      );
    });
  }
}
