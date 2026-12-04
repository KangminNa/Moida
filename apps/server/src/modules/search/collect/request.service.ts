import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Idempotency,
  LetterMail,
  ReaderActor,
  RuleViolation,
  TooManyRequests,
} from '../../platform';
import { Issue } from '../letter/issue';
import { IssueRepository } from '../letter/issue.repository';
import { LetterClock } from '../letter/letter-clock.policy';
import { SearchInput } from '../query/search.input';
import { SearchQuery } from '../query/search.query';
import { QuotaRules } from '../quota/quota.policy';
import { QuotaRepository } from '../quota/quota.repository';
import { UseCharge } from '../quota/use-charge';
import { Subscription } from '../subscription/subscription';
import { SubscriptionRepository } from '../subscription/subscription.repository';
import { Collect } from './collect';
import type { RequestInput } from './collect.input';
import { CollectRepository } from './collect.repository';
import { RequestedView } from './collect.view';
import { TopicRepository } from './topic.repository';

// 요청 글 (docs/검색.md 13e): 카드가 모자란(0~2장) 질문을 리서처 에이전트가 모아 글로 만들어 메일 한 통으로 보낸다.
//   ① 다시 찾아 3장 이상이면 422 already_found ② 사람마다 끝나지 않은 요청 글은 quota.requests_open까지 (422 requests_full)
//   ③ 남은 횟수가 없으면 429 quota_exceeded (요청할 때는 보기만, 글을 보낼 때 센다: 찾지 못하면 세지 않는다)
//   ④ 칸(카테고리 · 지역, 칸이 없으면 질문 열쇠)에 도는 수집이 있으면 거기에 붙고, 없으면 하루 수집 한도 안에서 새로 연다 (422 collects_full)
//   ⑤ 그 수집을 기다리는 요청 글 회차(once)와 한 번 받기 구독을 함께 만든다. 같은 request_id는 한 번
// 수집 · 칸 · 회차 · 구독 묶음을 한 번에 쓰는 한 곳이다 (search/CLAUDE.md의 예외)
@Injectable()
export class RequestService extends BaseService {
  /** 이만큼 찾히면 요청 글 대신 검색 결과를 본다 */
  static readonly ENOUGH = 3;
  private static readonly ONCE = 'search_request';

  constructor(
    db: Database,
    private readonly mail: LetterMail,
    private readonly searches: SearchQuery,
  ) {
    super(db);
  }

  async request(actor: Actor, req: RequestInput): Promise<RequestedView> {
    const me = ReaderActor.require(actor);
    const spaceId = me.readerSpaceId;
    this.mail.assertReady();
    const now = new Date();
    const set = await this.searches.ruleSet(spaceId);
    const found = await this.searches.collect(spaceId, SearchInput.from({ q: req.q }), now, set);
    const r = found.reading;
    if (found.top.length + found.related.length >= RequestService.ENOUGH)
      throw new RuleViolation('이미 찾을 수 있는 자료가 있어요. 검색 결과를 보세요').because(
        'already_found',
      );
    const category = r.categories[0] ?? '';
    const region = r.region ?? '';
    return this.transaction(async (tx) => {
      const once = new Idempotency(tx, me.id, req.requestId, RequestService.ONCE);
      const before = await once.previous();
      if (before)
        return new RequestedView(String(before.subscriptionId), {
          id: String(before.collectId),
          status: 'collecting',
        });
      const subs = new SubscriptionRepository(tx);
      await subs.lockReader(me.id);
      const n = await new QuotaRepository(tx).numbers(spaceId);
      if ((await subs.counts(me.id)).requests >= n.requestsOpen)
        throw new RuleViolation(`요청한 글은 ${n.requestsOpen}개까지 기다릴 수 있어요`).because(
          'requests_full',
        );
      if ((await new UseCharge(tx, spaceId).payable(me.id, r.key, now)) === null)
        throw new TooManyRequests(
          `이번 주 횟수를 다 썼어요. ${QuotaRules.resetsAt(now).toISOString()}에 다시 차요`,
        ).because('quota_exceeded');
      const topics = new TopicRepository(tx);
      const topic = category === '' ? null : await topics.cell(spaceId, category, region);
      if (topic) {
        topic.requested();
        await topics.save(topic);
      }
      const collects = new CollectRepository(tx);
      await collects.lockCell(spaceId, topic?.id ?? null, r.key);
      let collect = await collects.running(spaceId, topic?.id ?? null, r.key, now);
      if (!collect) {
        const today = await collects.openedToday(spaceId, now);
        if (today.daily + today.request >= n.collectsDaily)
          throw new RuleViolation('오늘은 더 모을 수 없어요. 내일 다시 해 주세요').because(
            'collects_full',
          );
        const reading = {
          words: r.words,
          categories: r.categories,
          region: r.region,
          from: r.from,
          to: r.to,
        };
        collect = Collect.open(
          {
            spaceId,
            topicId: topic?.id ?? null,
            key: r.key,
            q: req.q,
            reading,
            why: 'request',
            slot: LetterClock.slot(now),
          },
          now,
        );
        await collects.save(collect);
      }
      const subscription = Subscription.open(
        {
          spaceId,
          readerId: me.id,
          q: req.q,
          key: r.key,
          category,
          region,
          cadence: 'once',
          format: 'newsletter',
          collectId: collect.id,
        },
        now,
      );
      await subs.save(subscription);
      await RequestService.waitIssue(
        new IssueRepository(tx),
        spaceId,
        req.q,
        r.key,
        collect.id,
        now,
      );
      await once.remember({ subscriptionId: subscription.id, collectId: collect.id });
      return new RequestedView(subscription.id, { id: collect.id, status: collect.status });
    });
  }

  /** 그 수집을 기다리는 오늘의 요청 글 회차 (같은 질문이면 하나) */
  private static async waitIssue(
    repo: IssueRepository,
    spaceId: string,
    q: string,
    key: string,
    collectId: string,
    now: Date,
  ): Promise<void> {
    const stream = { q, key, cadence: 'once' as const, format: 'newsletter' as const };
    const slot = LetterClock.slot(now);
    await repo.lockStream(spaceId, stream, slot);
    const issue =
      (await repo.ofSlot(spaceId, stream, slot)) ?? Issue.open(stream, spaceId, slot, now);
    if (issue.collectId === collectId && issue.status === 'collecting') return;
    issue.waitFor(collectId);
    await repo.save(issue);
  }
}
