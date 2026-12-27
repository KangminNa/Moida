import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, Idempotency } from '../../platform';
import type { SessionRuleEditInput } from './session-rule.input';
import { SessionRuleQuery } from './session-rule.query';
import { SessionRuleRepository } from './session-rule.repository';
import type { SessionRuleListView } from './session-rule.view';

// 사람이 규칙을 고치고 켜고 끈다 (docs/세션.md 12장). 사람이 정한 것은 AI가 바꾸지 못한다
@Injectable()
export class SessionRuleService extends BaseService {
  private static readonly EDIT = 'session_rule_edit';

  constructor(
    db: Database,
    private readonly rules: SessionRuleQuery,
  ) {
    super(db);
  }

  async edit(actor: Actor, id: string, req: SessionRuleEditInput): Promise<SessionRuleListView> {
    await this.rules.assertEditable(actor, id);
    await this.transaction(async (tx) => {
      const once = Idempotency.forActor(tx, actor, req.requestId, SessionRuleService.EDIT);
      if (await once.previous()) return;
      const repo = new SessionRuleRepository(tx);
      const rule = await repo.lock(actor.requireSpace(), id);
      rule.assertVersion(req.version);
      const now = new Date();
      if (req.rule !== null && req.rule !== rule.text) {
        const fresh = rule.rewrite(req.rule, now);
        await repo.save(fresh);
      } else rule.turn(req.on, now);
      await repo.save(rule);
      await once.remember({ id });
    });
    return this.rules.list(actor);
  }
}
