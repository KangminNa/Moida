import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Forbidden,
  InvalidRequest,
  RuleViolation,
} from '../../platform';
import { SessionRule } from './session-rule';
import { SessionRulePolicy } from './session-rule.policy';
import { SessionRuleQuery } from './session-rule.query';
import { SessionRuleRepository } from './session-rule.repository';
import { SessionRuleAnswerView, SessionRuleTakeView } from './session-rule.view';
import {
  type RuleFound,
  type SessionRuleAnswerInput,
  type SessionRuleTakeInput,
} from './session-rule-answer.input';
import { SessionRuleAskPolicy } from './session-rule-ask.policy';
import { SessionRuleRead } from './session-rule-read';
import { SessionRuleReadRepository } from './session-rule-read.repository';
import {
  type PersonWord,
  SessionRuleWordsQuery,
  type SessionWords,
} from './session-rule-words.query';

/**
 * 조용해진 세션에서 되풀이된 지적을 뽑는 큐 (docs/세션.md 12장). 서버 러너만 부른다: 하나를 꺼내 빠른 모델에 한 번 묻고
 * 답 글을 그대로 돌려준다. 무엇을 남기고 켤지는 서버가 정한다 (서버에는 AI가 없다)
 */
@Injectable()
export class SessionRuleLearnService extends BaseService {
  /** 하루에 모델에게 묻는 세션 수 (구독 사용량) */
  static readonly DAILY = 100;
  private static readonly LOOK = 30;
  private static readonly NEW_MAX = 5;

  constructor(
    db: Database,
    private readonly words: SessionRuleWordsQuery,
    private readonly rules: SessionRuleQuery,
  ) {
    super(db);
  }

  async take(actor: Actor, _input: SessionRuleTakeInput): Promise<SessionRuleTakeView> {
    const spaceId = SessionRuleLearnService.server(actor);
    const now = new Date();
    if (!(await this.ready(spaceId, now))) return new SessionRuleTakeView(null);
    for (const id of await this.words.due(spaceId, now, SessionRuleLearnService.LOOK)) {
      const found = await this.words.of(spaceId, id);
      if (!found) continue;
      const known = await this.rules.known(spaceId, found.ownerId, found.repo, found.cwd);
      const item = await this.transaction(async (tx) => {
        const reads = new SessionRuleReadRepository(tx);
        const read = await reads.lockOrOpen(spaceId, id, now);
        const asked = SessionRuleAskPolicy.of(
          found.words.filter((w) => w.n > read.toN),
          known,
        );
        if (asked) read.take({ toN: asked.toN, rules: known.map((r) => r.id) }, now);
        else read.done(Math.max(read.toN, found.lastN), now);
        await reads.save(read);
        return asked && { id, ask: asked.text };
      });
      if (item) return new SessionRuleTakeView(item);
    }
    return new SessionRuleTakeView(null);
  }

  async answer(actor: Actor, input: SessionRuleAnswerInput): Promise<SessionRuleAnswerView> {
    const spaceId = SessionRuleLearnService.server(actor);
    const found = await this.words.of(spaceId, input.id);
    return this.transaction(async (tx) => {
      const now = new Date();
      const reads = new SessionRuleReadRepository(tx);
      const read = await reads.lock(spaceId, input.id);
      const { toN, rules } = read.given;
      let items: readonly RuleFound[] | null = null;
      try {
        items = input.error === null ? input.items : null;
      } catch (error) {
        if (!(error instanceof InvalidRequest)) throw error;
      }
      if (items === null || found === null) {
        read.failed(now);
        await reads.save(read);
        return new SessionRuleAnswerView(0, 0, 0);
      }
      const said = new Map(
        found.words.filter((w) => w.n > read.toN && w.n <= toN).map((w) => [w.n, w]),
      );
      const view = await SessionRuleLearnService.settle(
        new SessionRuleRepository(tx),
        { spaceId, found, said, rules, items },
        now,
      );
      read.done(toN, now);
      await reads.save(read);
      return view;
    });
  }

  /** 사람이 하지 않은 말을 근거로 든 것은 버린다. 새 규칙을 먼저 만들어 뒤집힌 규칙이 가리키게 한다 */
  private static async settle(
    repo: SessionRuleRepository,
    given: {
      spaceId: string;
      found: SessionWords;
      said: ReadonlyMap<number, PersonWord>;
      rules: readonly string[];
      items: readonly RuleFound[];
    },
    now: Date,
  ): Promise<SessionRuleAnswerView> {
    const { spaceId, found, said, rules, items } = given;
    const known = await repo.lockAll(spaceId, rules);
    const texts = new Set([...known.values()].map((r) => r.text));
    const wordsOf = (from: readonly number[]) => from.flatMap((n) => said.get(n) ?? []);
    const fresh: { rule: SessionRule; from: readonly number[] }[] = [];
    let again = 0;
    let ended = 0;
    for (const item of items) {
      const words = wordsOf(item.from);
      const [first] = words;
      if (!first) continue;
      if ('rule' in item) {
        if (fresh.length >= SessionRuleLearnService.NEW_MAX || texts.has(item.rule)) continue;
        if (SessionRulePolicy.forbidden(item.rule)) continue;
        const place = item.mine ? null : SessionRulePolicy.placeOf(found.repo, found.cwd);
        const origin = { spaceId, ownerId: found.ownerId, place };
        const rule = SessionRule.candidate(origin, item.rule, now);
        await repo.save(rule);
        texts.add(item.rule);
        for (const word of words) await repo.prove(rule, word, found.ownerId, now);
        rule.heard(1, item.always && words.some((w) => SessionRulePolicy.plain(w.text)), now);
        await repo.save(rule);
        fresh.push({ rule, from: item.from });
      } else if ('same' in item) {
        const rule = known.get(rules[item.same] ?? '');
        if (!rule) continue;
        for (const word of words) await repo.prove(rule, word, found.ownerId, now);
        if (rule.foreignTo(found.ownerId)) rule.shareWithTeam(now);
        else rule.heard(await repo.talksOf(rule.id), false, now);
        await repo.save(rule);
        again++;
      }
    }
    for (const item of items) {
      if (!('ends' in item) || wordsOf(item.from).length === 0) continue;
      const rule = known.get(rules[item.ends] ?? '');
      // 남이 한 말의 규칙은 내 말로 끄지 않는다
      if (!rule || rule.ownerId !== found.ownerId) continue;
      const newer = fresh.find((f) => f.from.some((n) => item.from.includes(n)))?.rule ?? null;
      rule.endedBy(newer, now);
      await repo.save(rule);
      ended++;
    }
    return new SessionRuleAnswerView(fresh.length, again, ended);
  }

  /** 꺼내도 되나: 도는 것이 없고 하루 몫이 남았다. 러너가 멈춰 남은 것은 다시 큐로 */
  private ready(spaceId: string, now: Date): Promise<boolean> {
    return this.transaction(async (tx) => {
      const reads = new SessionRuleReadRepository(tx);
      const taken = await reads.taken(spaceId);
      if (taken) {
        if (!taken.staleAt(now)) return false;
        taken.failed(now);
        await reads.save(taken);
      }
      const day = new Date(now.getTime() - 86_400_000);
      return (await reads.askedSince(spaceId, day)) < SessionRuleLearnService.DAILY;
    });
  }

  private static server(actor: Actor): string {
    if (!actor.onServer()) throw new Forbidden('server', '서버 러너만 할 수 있어요');
    return actor.requireSpace();
  }
}
