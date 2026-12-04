import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AttemptLimiter,
  BaseService,
  Database,
  type Sql,
  TooManyRequests,
  Unauthenticated,
} from '../../platform';
import { Article } from '../article/article';
import { ArticleIdInput } from '../article/article.input';
import { ArticleQuery } from '../article/article.query';
import { ArticleRepository } from '../article/article.repository';
import { ArticleOffer } from '../article/article-offer.policy';
import { Write } from '../article/write';
import { WriteRepository } from '../article/write.repository';
import { QuotaRules } from '../quota/quota.policy';
import { QuotaQuery } from '../quota/quota.query';
import { QuotaRepository } from '../quota/quota.repository';
import { UseCharge } from '../quota/use-charge';
import { ReaderSeat } from '../reader/reader-seat.policy';
import type { SearchInput } from './search.input';
import { type LiveFound, SearchQuery } from './search.query';
import { SearchArticleView, type SearchResultView } from './search.view';
import { SearchRecord } from './search-record';
import { SearchRecordRepository } from './search-record.repository';

/** 글 고르기의 결과 (트랜잭션 → 응답) */
type Offered =
  | { status: 'ready'; articleId: string }
  | { status: 'writing'; writeId: string }
  | { status: 'none'; reason: 'empty' | 'thin' | 'limit' };

// 검색 (docs/검색.md 4장 ①~⑤ + 13b ⑥): 모집단을 정하고(읽기, 트랜잭션 밖) 기록 · 모집단 · 글 고르기를 한 트랜잭션에.
// 가입한 사람 · 관리자만 (아니면 401 login_required). 가입한 사람은 사람마다 1분에 30번, 글을 받으면 몫을 센다.
// 글이 없으면 글 일을 열어 Moda 에이전트에게 맡긴다 (일 요청 이벤트, 같은 트랜잭션). 에이전트 · 기기(MCP search_cards)는 글 없이 모집단만.
// 카드가 0~2장이면 글을 쓰지 않고, 가입한 사람에게는 요청 글(canRequest, 13e)을 연다.
// 검색 흐름은 기록 · 글 · 글 일 · 횟수 묶음을 한 번에 쓰는 한 곳이라 그 묶음들의 Repository를 함께 쓴다 (search/CLAUDE.md)
@Injectable()
export class SearchService extends BaseService {
  private readonly perReader = new AttemptLimiter(30, 60_000);

  constructor(
    db: Database,
    private readonly searches: SearchQuery,
    private readonly articles: ArticleQuery,
    private readonly quota: QuotaQuery,
  ) {
    super(db);
  }

  /** 사람의 검색 (REST): 모집단 + 글 + 남은 횟수 */
  async search(actor: Actor, req: SearchInput): Promise<SearchResultView> {
    const seat = ReaderSeat.of(actor);
    if (seat.readerId !== null) this.perReader.hit(seat.readerId);
    const now = new Date();
    const found = await this.searches.collectLive(seat.spaceId, req, now);
    const { queryId, offered } = await this.transaction(async (tx) => {
      const id = await SearchService.keep(tx, seat.spaceId, req.q, found, actor.kind, now);
      return { queryId: id, offered: await SearchService.offer(tx, seat, found, now) };
    });
    const article =
      offered.status === 'ready'
        ? new SearchArticleView(
            'ready',
            await this.articles.get(actor, ArticleIdInput.from(offered.articleId)),
          )
        : offered.status === 'writing'
          ? new SearchArticleView('writing', null, offered.writeId)
          : new SearchArticleView(
              'none',
              null,
              null,
              offered.reason,
              seat.readerId !== null && offered.reason !== 'limit',
            );
    const quota = seat.readerId === null ? null : await this.quota.left(actor);
    return SearchQuery.view(found, queryId, article, quota);
  }

  /** 에이전트 · 기기의 검색 (MCP search_cards): 모집단만, 글 · 횟수 없음 */
  async searchByTool(actor: Actor, req: SearchInput): Promise<SearchResultView> {
    const spaceId = actor.spaceId;
    if (spaceId === null) throw new Unauthenticated('연결한 기기 · 에이전트만 써요');
    const now = new Date();
    const found = await this.searches.collectLive(spaceId, req, now);
    const queryId = await this.transaction((tx) =>
      SearchService.keep(tx, spaceId, req.q, found, actor.kind, now),
    );
    return SearchQuery.view(found, queryId, null, null);
  }

  /** 기록 · 모집단. 기록의 id */
  private static async keep(
    tx: Sql,
    spaceId: string,
    q: string,
    found: LiveFound,
    actorKind: string,
    now: Date,
  ): Promise<string> {
    const r = found.reading;
    const records = new SearchRecordRepository(tx);
    await records.keepPopulation(spaceId, {
      hash: found.hash,
      cardIds: [...found.top, ...found.related].map((s) => s.card.id),
      weightsSeq: found.weightsSeq,
      rulesDigest: r.rulesDigest,
      trialId: found.trialId,
      topSize: found.top.length,
    });
    const record = SearchRecord.open(
      {
        spaceId,
        q,
        key: r.key,
        reading: {
          words: r.words,
          region: r.region,
          from: r.from,
          to: r.to,
          categories: r.categories,
          related: r.related,
        },
        populationHash: found.hash,
        size: found.top.length + found.related.length,
        actorKind,
        pilot: found.pilot,
      },
      now,
    );
    await records.save(record);
    return record.id;
  }

  /** ⑥ 글 고르기 (ArticleOffer): 캐시 글 · 도는 글 일 · 새 글 일 · 한도 */
  private static async offer(
    tx: Sql,
    seat: ReaderSeat,
    found: LiveFound,
    now: Date,
  ): Promise<Offered> {
    const { spaceId, readerId } = seat;
    const key = found.reading.key;
    const size = found.top.length + found.related.length;
    const articles = new ArticleRepository(tx);
    const writes = new WriteRepository(tx);
    const charge = readerId === null ? null : new UseCharge(tx, spaceId);
    const pay = readerId === null || !charge ? 'owner' : await charge.payable(readerId, key, now);
    const cached = size === 0 ? null : await articles.cached(spaceId, key, found.hash);
    const running =
      size === 0 || cached ? null : await writes.running(spaceId, key, found.hash, now);
    const daily = (await new QuotaRepository(tx).numbers(spaceId)).spaceDaily;
    const room = (await writes.openedToday(spaceId, now)) < daily;
    const latest = await articles.latestOfKey(spaceId, key);
    const step = ArticleOffer.next({
      size,
      pay,
      cached: cached !== null,
      running: running !== null,
      room,
      baseFresh: latest !== null && Article.fresh(latest.created_at, now),
    });
    switch (step) {
      case 'empty':
      case 'thin':
      case 'limit':
        return { status: 'none', reason: step };
      case 'quota':
        throw new TooManyRequests(
          `이번 주 횟수를 다 썼어요. ${QuotaRules.resetsAt(now).toISOString()}에 다시 차요`,
        ).because('quota_exceeded');
      case 'ready':
        if (readerId !== null && charge && (pay === 'free' || pay === 'weekly'))
          await charge.charge(readerId, key, cached?.id ?? '', pay, now);
        return { status: 'ready', articleId: cached?.id ?? '' };
      case 'writing':
        return { status: 'writing', writeId: running?.id ?? '' };
      default: {
        const write = Write.open(
          {
            spaceId,
            key,
            populationHash: found.hash,
            baseArticleId: step === 'diff' ? (latest?.id ?? null) : null,
            readerId,
          },
          now,
        );
        await writes.save(write);
        return { status: 'writing', writeId: write.id };
      }
    }
  }
}
