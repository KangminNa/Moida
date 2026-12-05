import { Injectable, Logger } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  DomainError,
  Idempotency,
  SecretBox,
  StaleVersion,
} from '../../platform';
import { Card } from '../card/card';
import { CardRepository } from '../card/card.repository';
import { TopicRepository } from '../collect/topic.repository';
import { Feed } from './feed';
import { FeedGateway } from './feed.gateway';
import type { FeedAddInput, FeedChangeInput, FeedIdInput } from './feed.input';
import { FeedRepository } from './feed.repository';
import { FeedRunView, type FeedView } from './feed.view';
import { FeedItems } from './feed-items.policy';

// API 수집 쓰기 (docs/검색.md 13f). 관리자: 더하기 · 바꾸기 · 지금 돌려 보기. 서버(SearchFeedJob): 매일 한 번.
// 한 번 돌기: 짧게 읽고 → 트랜잭션 밖에서 API를 부르고(FeedGateway) → 한 트랜잭션에 카드들과 결과를 쓴다.
// 카드 묶음(CardRepository)을 함께 쓰는 예외 (CardService가 CollectRepository를 보는 것과 같은 까닭: 한 번에 같이 바뀐다)
@Injectable()
export class FeedService extends BaseService {
  private static readonly ADD = 'search_feed_add';
  private readonly logger = new Logger(FeedService.name);

  constructor(
    db: Database,
    private readonly box: SecretBox,
    private readonly gateway: FeedGateway,
  ) {
    super(db);
  }

  add(actor: Actor, req: FeedAddInput): Promise<FeedView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new FeedRepository(tx);
      const once = new Idempotency(tx, actor.id ?? spaceId, req.requestId, FeedService.ADD);
      const before = await once.previous();
      if (before) return (await repo.load(spaceId, String(before.feedId))).view();
      const topic = await new TopicRepository(tx).load(spaceId, req.topicId);
      const feed = Feed.open(spaceId, topic.id, req.setup, req.key, this.box);
      await repo.save(feed);
      await once.remember({ feedId: feed.id });
      return feed.view(topic.cell());
    });
  }

  change(actor: Actor, req: FeedChangeInput): Promise<FeedView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new FeedRepository(tx);
      const feed = await repo.lock(spaceId, req.id);
      if (feed.version !== req.version)
        throw new StaleVersion('다른 곳에서 먼저 바뀌었어요. 새로 불러온 뒤 다시 해 주세요');
      if (req.setup) feed.setUp(req.setup);
      if (req.key !== null) feed.replaceKey(req.key, this.box);
      if (req.status !== null) feed.change(req.status);
      feed.assertKeyed();
      await repo.save(feed);
      const topic = await new TopicRepository(tx).load(spaceId, feed.topicId);
      return feed.view(topic.cell());
    });
  }

  /** 관리자가 지금 돌려 본다 (오늘 이미 돌았어도) */
  run(actor: Actor, req: FeedIdInput): Promise<FeedRunView> {
    actor.assertOwner();
    return this.runOne(actor.requireSpace(), req.id, new Date());
  }

  /** 오늘 돌 것들을 차례로 (SearchFeedJob). 돈 수 */
  async runDaily(
    actor: Actor,
    spaceId: string,
    feedIds: readonly string[],
    now: Date,
  ): Promise<number> {
    actor.assertOwnerOrSystem();
    let ran = 0;
    for (const id of feedIds) {
      try {
        await this.runOne(spaceId, id, now);
        ran++;
      } catch (error) {
        this.logger.warn(`API 수집 ${id}: ${error instanceof Error ? error.message : error}`);
      }
    }
    return ran;
  }

  /** 서버 키를 바꾼 뒤 서비스 키를 다시 잠근다 (SecretRotation) */
  resealKeys(actor: Actor): Promise<number> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      const repo = new FeedRepository(tx);
      let count = 0;
      for (const feed of await repo.keyed()) {
        if (!feed.reseal(this.box)) continue;
        await repo.save(feed);
        count++;
      }
      return count;
    });
  }

  private async runOne(spaceId: string, feedId: string, now: Date): Promise<FeedRunView> {
    const { feed, cell } = await this.transaction(async (tx) => {
      const found = await new FeedRepository(tx).load(spaceId, feedId);
      const topic = await new TopicRepository(tx).load(spaceId, found.topicId);
      return { feed: found, cell: topic.cell() };
    });
    let items: Record<string, unknown>[] = [];
    let error = '';
    try {
      items = FeedItems.list(await this.gateway.json(feed.address(this.box, now)), feed.itemsPath);
      if (items.length === 0) error = '항목이 없어요 (항목 자리를 확인해 주세요)';
    } catch (e) {
      error = e instanceof DomainError || e instanceof Error ? e.message : String(e);
    }
    return this.transaction(async (tx) => {
      const cards = new CardRepository(tx);
      const result = { saved: 0, duplicate: 0, skipped: 0, error };
      for (const item of items) {
        const fields = FeedItems.card(item, feed.fields);
        let card: Card;
        try {
          card = Card.open(
            {
              ...fields,
              spaceId,
              kind: feed.kind,
              category: cell.category,
              region: fields.region ?? (cell.region || null),
              topics: [],
              quote: '',
              sourceName: feed.sourceName,
              license: feed.license,
              fetchedAt: now,
              expiresAt: null,
              taskId: null,
              createdBy: Card.COLLECTOR,
              feedId: feed.id,
            },
            now,
          );
        } catch {
          result.skipped++;
          continue;
        }
        if (await cards.sameAs(spaceId, card.digest)) {
          result.duplicate++;
          continue;
        }
        await cards.save(card);
        result.saved++;
      }
      if (!result.error && result.skipped > 0 && result.saved + result.duplicate === 0)
        result.error = '칸 맞추기에 맞는 항목이 없어요 (title · line · https url)';
      const repo = new FeedRepository(tx);
      const locked = await repo.lock(spaceId, feed.id);
      locked.ran(now, result.saved, result.error);
      await repo.save(locked);
      return new FeedRunView(locked.view(cell), result);
    });
  }
}
