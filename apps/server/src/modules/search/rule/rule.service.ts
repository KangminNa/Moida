import { Injectable } from '@nestjs/common';
import { type Actor, EntityService, Idempotency, type Sql } from '../../platform';
import { Rule } from './rule';
import type { AddRuleInput, AddWeightsInput, RuleStatusInput } from './rule.input';
import { RuleRepository } from './rule.repository';
import { Weights } from './weights';
import { WeightsRepository } from './weights.repository';

// 규칙 · 가중치 판 쓰기 (관리자, docs/검색.md 13.3). AI의 제안(candidate)과 견주기 · 시범은 S4에서 더한다
@Injectable()
export class RuleService extends EntityService<Rule> {
  private static readonly ADD = 'search_rule_add';
  private static readonly WEIGHTS = 'search_weights_add';

  protected store(tx: Sql): RuleRepository {
    return new RuleRepository(tx);
  }

  /** 관리자가 규칙 하나를 쓴다 (바로 active). 같은 requestId는 처음 규칙 */
  add(actor: Actor, req: AddRuleInput): Promise<Rule> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const rules = new RuleRepository(tx);
      const once = new Idempotency(tx, actor.id ?? spaceId, req.requestId, RuleService.ADD);
      const before = await once.previous();
      if (before) return rules.load(spaceId, String(before.ruleId));
      const rule = Rule.open(
        {
          spaceId,
          kind: req.kind,
          term: req.term,
          value: req.value,
          createdBy: Rule.OWNER,
          taskId: null,
        },
        new Date(),
      );
      await rules.save(rule);
      await once.remember({ ruleId: rule.id });
      return rule;
    });
  }

  /** 상태 바꾸기 (쓰기 · 내리기 · 되살리기). 본 version이 지금과 다르면 409 */
  setStatus(actor: Actor, req: RuleStatusInput): Promise<Rule> {
    return this.changeAsOwner(actor, req, (rule) => rule.setStatus(req.status));
  }

  /** 가중치 새 판 (빠진 칸은 기본 판의 값). 같은 requestId는 처음 판 */
  addWeights(actor: Actor, req: AddWeightsInput): Promise<Weights> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const sets = new WeightsRepository(tx);
      const once = new Idempotency(tx, actor.id ?? spaceId, req.requestId, RuleService.WEIGHTS);
      const before = await once.previous();
      if (before) return sets.load(spaceId, String(before.weightsId));
      const set = Weights.open(
        { spaceId, seq: await sets.nextSeq(spaceId), values: req.values, createdBy: Rule.OWNER },
        new Date(),
      );
      await sets.save(set);
      await once.remember({ weightsId: set.id });
      return set;
    });
  }
}
