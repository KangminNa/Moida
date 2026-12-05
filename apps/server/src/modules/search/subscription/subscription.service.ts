import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Conflict,
  Database,
  Forbidden,
  LetterMail,
  MemberActor,
  RuleViolation,
  SecretBox,
  StaleVersion,
} from '../../platform';
import { QueryReading } from '../query/query-reading.policy';
import { SearchQuery } from '../query/search.query';
import { QuotaRepository } from '../quota/quota.repository';
import { Subscription } from './subscription';
import type {
  SubscribeInput,
  SubscriptionChangeInput,
  SubscriptionIdInput,
  UnsubscribeInput,
} from './subscription.input';
import { SubscriptionRepository } from './subscription.repository';
import type { SubscriptionView } from './subscription.view';
import { UnsubscribeToken } from './unsubscribe-token.policy';

// 구독 쓰기 (docs/검색.md 13d): 가입한 사람이 구독하기 · 바꾸기 · 그만두기, 메일의 해지 링크.
// 사람마다 살아 있는 되풀이 구독은 quota.subscriptions_max까지 (기본 1). 찼으면 409 subscription_exists:
// 화면이 지금 구독을 보여 주고, 그만두고 새로 받기를 고르면 replace에 그 id를 실어 한 트랜잭션에서 바꾼다.
// 질문 열쇠 · 칸(카테고리 · 지역)은 구독할 때의 질문 읽기로 적는다 (매일 칸 수집이 이 칸을 모은다)
@Injectable()
export class SubscriptionService extends BaseService {
  private readonly tokens: UnsubscribeToken;

  constructor(
    db: Database,
    box: SecretBox,
    private readonly mail: LetterMail,
    private readonly searches: SearchQuery,
  ) {
    super(db);
    this.tokens = new UnsubscribeToken(box);
  }

  async subscribe(actor: Actor, req: SubscribeInput): Promise<SubscriptionView> {
    const me = MemberActor.require(actor);
    this.mail.assertReady();
    const now = new Date();
    const set = await this.searches.ruleSet(me.memberSpaceId);
    const reading = QueryReading.read(req.q, set.rules, QueryReading.today(now));
    return this.transaction(async (tx) => {
      const repo = new SubscriptionRepository(tx);
      await repo.lockReader(me.id);
      const max = (await new QuotaRepository(tx).numbers(me.memberSpaceId)).subscriptionsMax;
      if (max === 0)
        throw new RuleViolation('지금은 구독을 받지 않아요').because('subscriptions_closed');
      if (await repo.sameKey(me.id, reading.key))
        throw new Conflict('이미 구독한 검색이에요').because('already_subscribed');
      if (req.replace !== null) {
        const old = await repo.lock(me.memberSpaceId, req.replace);
        if (old.readerId !== me.id) throw new Forbidden('subscription', '내 구독이 아니에요');
        old.stop(now);
        await repo.save(old);
      }
      if ((await repo.counts(me.id)).recurring >= max)
        throw new Conflict(`구독은 ${max}개까지예요`).because('subscription_exists');
      const subscription = Subscription.open(
        {
          spaceId: me.memberSpaceId,
          readerId: me.id,
          q: req.q,
          key: reading.key,
          category: reading.categories[0] ?? '',
          region: reading.region ?? '',
          cadence: req.cadence,
          format: req.format,
          collectId: null,
        },
        now,
      );
      await repo.save(subscription);
      return subscription.view();
    });
  }

  async change(actor: Actor, req: SubscriptionChangeInput): Promise<SubscriptionView> {
    const me = MemberActor.require(actor);
    return this.transaction(async (tx) => {
      const repo = new SubscriptionRepository(tx);
      const subscription = await this.mine(repo, me, req.id);
      if (subscription.version !== req.version)
        throw new StaleVersion('다른 곳에서 먼저 바뀌었어요. 새로 불러온 뒤 다시 해 주세요');
      subscription.change(req.cadence, req.format);
      await repo.save(subscription);
      return subscription.view();
    });
  }

  async stop(actor: Actor, req: SubscriptionIdInput): Promise<void> {
    const me = MemberActor.require(actor);
    await this.transaction(async (tx) => {
      const repo = new SubscriptionRepository(tx);
      const subscription = await this.mine(repo, me, req.id);
      subscription.stop(new Date());
      await repo.save(subscription);
    });
  }

  /** 메일의 해지 링크 (로그인 없이): 서명이 맞으면 그 구독만 멈춘다. 답은 늘 같다 */
  async unsubscribe(req: UnsubscribeInput): Promise<void> {
    const id = this.tokens.open(req.token);
    if (id === null) return;
    await this.transaction(async (tx) => {
      const repo = new SubscriptionRepository(tx);
      const subscription = await repo.byId(id);
      if (!subscription) return;
      subscription.stop(new Date());
      await repo.save(subscription);
    });
  }

  private async mine(
    repo: SubscriptionRepository,
    me: { readonly memberSpaceId: string; readonly id: string },
    id: string,
  ): Promise<Subscription> {
    const subscription = await repo.lock(me.memberSpaceId, id);
    if (subscription.readerId !== me.id) throw new Forbidden('subscription', '내 구독이 아니에요');
    return subscription;
  }
}
