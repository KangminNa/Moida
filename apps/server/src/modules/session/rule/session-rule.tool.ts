import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { SessionRulesInput } from './session-rule.input';
import { SessionRuleQuery } from './session-rule.query';
import type {
  SessionRuleAnswerView,
  SessionRulesView,
  SessionRuleTakeView,
} from './session-rule.view';
import { SessionRuleAnswerInput, SessionRuleTakeInput } from './session-rule-answer.input';
import { SessionRuleLearnService } from './session-rule-learn.service';

// 되풀이된 지적의 규칙 도구 (docs/세션.md 12장). 설명은 session.tools.ko.json에

/** session_rules: 이 자리에서 지킬 규칙. 앱이 첫 질문에 붙이고 Moda의 러너가 회차 앞에 붙인다 */
@Injectable()
export class SessionRulesTool extends BaseTool {
  readonly name = 'session_rules';
  readonly scope = Actor.AGENT;
  override readonly orScope = Actor.MEMORY;
  override readonly team = true;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      repo: { type: 'string', minLength: 1, maxLength: SessionRulesInput.REPO_MAX },
      cwd: { type: 'string', minLength: 1, maxLength: SessionRulesInput.CWD_MAX },
    },
  };

  constructor(private readonly query: SessionRuleQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionRulesView> {
    return this.query.rules(actor, SessionRulesInput.fromTool(raw));
  }
}

/** session_rule_take: 서버 러너가 규칙을 뽑을 세션 하나를 꺼낸다 */
@Injectable()
export class SessionRuleTakeTool extends BaseTool {
  readonly name = 'session_rule_take';
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  override readonly polled = true;
  readonly inputSchema = { properties: {} };

  constructor(private readonly service: SessionRuleLearnService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionRuleTakeView> {
    return this.service.take(actor, SessionRuleTakeInput.fromTool(raw));
  }
}

/** session_rule_answer: 꺼낸 세션의 답 (모델의 글 그대로) */
@Injectable()
export class SessionRuleAnswerTool extends BaseTool {
  readonly name = 'session_rule_answer';
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      id: { type: 'string', format: 'uuid' },
      text: { type: 'string', maxLength: SessionRuleAnswerInput.TEXT_MAX },
      error: { type: 'string', maxLength: 300 },
    },
    required: ['id'],
  };

  constructor(private readonly service: SessionRuleLearnService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionRuleAnswerView> {
    return this.service.answer(actor, SessionRuleAnswerInput.fromTool(raw));
  }
}
