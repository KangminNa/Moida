import { Injectable, Logger } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  LetterMail,
  MemberDirectory,
  SecretBox,
  type Sql,
} from '../../platform';
import { UseCharge } from '../quota/use-charge';
import { SubscriptionRepository } from '../subscription/subscription.repository';
import { UnsubscribeToken } from '../subscription/unsubscribe-token.policy';
import type { Delivery } from './delivery';
import { type Claimed, DeliveryRepository } from './delivery.repository';
import { IssueRepository } from './issue.repository';

/** 한 통의 결과 */
type Outcome = 'sent' | 'blocked' | { error: string };

// 구독 메일 보내기 (docs/검색.md 13d, SearchLetterJob이 부른다): 잡기(트랜잭션) → 메일(트랜잭션 밖) → 결과 적기(트랜잭션).
// 한 차례에 BATCH줄씩 ROUNDS번까지. 주소는 잡을 때 회원 주소록(platform MemberDirectory)에서 읽어 메모리에서만 쓴다 (기록 · 로그에 남기지 않는다).
// 탈퇴했으면(주소 없음) 건너뛰고 그 구독을 멈춘다. 메일 한도에 닿으면 그 줄을 pending으로 돌리고 이번 차례를 끝낸다.
// 요청 글의 한 통이 끝나면 그 구독을 done으로, 글이 있으면 그 사람의 몫을 센다 (요청할 때는 남은 횟수만 보았다).
// 보내기 · 구독 · 횟수 묶음을 함께 쓰는 한 곳이다 (search/CLAUDE.md의 예외)
@Injectable()
export class DeliveryService extends BaseService {
  private static readonly BATCH = 50;
  private static readonly ROUNDS = 3;
  private readonly logger = new Logger('구독 메일');
  private readonly tokens: UnsubscribeToken;

  constructor(
    db: Database,
    box: SecretBox,
    private readonly mail: LetterMail,
    private readonly directory: MemberDirectory,
  ) {
    super(db);
    this.tokens = new UnsubscribeToken(box);
  }

  /** 보낼 줄을 보낸다. 보낸 수 */
  async deliver(actor: Actor, now: Date): Promise<number> {
    actor.assertOwnerOrSystem();
    if (!this.mail.ready()) return 0;
    let sent = 0;
    for (let round = 0; round < DeliveryService.ROUNDS; round++) {
      const claimed = await this.transaction((tx) => this.claim(tx, now));
      if (claimed.length === 0) break;
      const outcomes = new Map<string, Outcome>();
      for (const c of claimed) {
        const outcome = await this.post(c);
        outcomes.set(c.delivery.id, outcome);
        if (outcome === 'blocked') break;
      }
      await this.transaction((tx) => DeliveryService.report(tx, claimed, outcomes, new Date()));
      sent += [...outcomes.values()].filter((o) => o === 'sent').length;
      if ([...outcomes.values()].includes('blocked')) break;
    }
    return sent;
  }

  /** 한 통 (주소가 있는 줄만 온다) */
  private async post(c: Claimed): Promise<Outcome> {
    const t = encodeURIComponent(this.tokens.sign(c.delivery.subscriptionId));
    try {
      return await this.mail.send({
        to: c.email ?? '',
        subject: c.issue.subject,
        markdown: c.issue.markdown,
        unsubscribePath: `/search/unsubscribe?t=${t}`,
        oneClickPath: `/api/subscriptions/unsubscribe?t=${t}`,
      });
    } catch (error) {
      // 메일 서버의 글에 든 주소는 지운다
      const text = String(error instanceof Error ? error.message : error)
        .replace(/[^\s<>]+@[^\s<>]+/g, '(주소)')
        .slice(0, 300);
      this.logger.warn(`구독 메일을 보내지 못했어요: ${text}`);
      return { error: text };
    }
  }

  /** 잡는다: 받을 사람이 없는 줄은 여기서 건너뛰고, 나머지는 claimed_at을 적어 돌려준다 */
  private async claim(tx: Sql, now: Date): Promise<Claimed[]> {
    const repo = new DeliveryRepository(tx);
    const subs = new SubscriptionRepository(tx);
    const ready: Claimed[] = [];
    const emailsOf = async (ids: readonly string[]) =>
      new Map([...(await this.directory.profiles(tx, ids))].map(([id, p]) => [id, p.email]));
    for (const c of await repo.claim(DeliveryService.BATCH, now, emailsOf)) {
      if (c.email === null || c.subscription !== 'active') {
        c.delivery.skip();
        await repo.save(c.delivery);
        if (c.email === null) await DeliveryService.stopSubscription(subs, c, now);
        continue;
      }
      c.delivery.claim(now);
      await repo.save(c.delivery);
      ready.push(c);
    }
    return ready;
  }

  /** 결과를 적는다. 끝난 회차는 sent, 요청 글은 구독을 done으로 · 몫을 센다 */
  private static async report(
    tx: Sql,
    claimed: readonly Claimed[],
    outcomes: ReadonlyMap<string, Outcome>,
    now: Date,
  ): Promise<void> {
    const repo = new DeliveryRepository(tx);
    const subs = new SubscriptionRepository(tx);
    const byId = new Map<string, Delivery>(
      (await repo.some(claimed.map((c) => c.delivery.id))).map((d) => [d.id, d]),
    );
    for (const c of claimed) {
      const d = byId.get(c.delivery.id);
      if (!d) continue;
      const outcome = outcomes.get(d.id) ?? 'blocked';
      if (outcome === 'sent') d.sent(now);
      else if (outcome === 'blocked') d.blocked();
      else d.failed(outcome.error);
      await repo.save(d);
      if (c.issue.cadence !== 'once' || (outcome !== 'sent' && d.pending)) continue;
      await DeliveryService.finishRequest(tx, subs, c, outcome === 'sent', now);
    }
    const issues = new IssueRepository(tx);
    for (const issueId of new Set(claimed.map((c) => c.issue.id))) {
      if (await repo.open(issueId)) continue;
      const issue = await issues.lock(
        claimed.find((c) => c.issue.id === issueId)?.issue.space_id ?? '',
        issueId,
      );
      issue.sent(now);
      await issues.save(issue);
    }
  }

  /** 요청 글의 한 통이 끝났다: 구독을 done으로, 보냈고 글이 있으면 몫을 센다 */
  private static async finishRequest(
    tx: Sql,
    subs: SubscriptionRepository,
    c: Claimed,
    sent: boolean,
    now: Date,
  ): Promise<void> {
    const subscription = await subs.lock(c.issue.space_id, c.delivery.subscriptionId);
    subscription.finish(now);
    await subs.save(subscription);
    if (!sent || c.issue.article_id === null) return;
    const charge = new UseCharge(tx, c.issue.space_id);
    const pay = await charge.payable(c.delivery.readerId, c.issue.key, now);
    if (pay !== 'counted')
      await charge.charge(
        c.delivery.readerId,
        c.issue.key,
        c.issue.article_id,
        pay ?? 'weekly',
        now,
      );
  }

  private static async stopSubscription(
    subs: SubscriptionRepository,
    c: Claimed,
    now: Date,
  ): Promise<void> {
    const subscription = await subs.lock(c.issue.space_id, c.delivery.subscriptionId);
    subscription.stop(now);
    await subs.save(subscription);
  }
}
