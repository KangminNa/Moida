import type { Sql } from '../../platform';
import { ArticleRepository } from '../article/article.repository';
import { Write } from '../article/write';
import { WriteRepository } from '../article/write.repository';
import { Population } from '../query/population.policy';
import { SearchRecordRepository } from '../query/search-record.repository';
import { QuotaRepository } from '../quota/quota.repository';
import { Delivery } from './delivery';
import { DeliveryRepository } from './delivery.repository';
import type { Issue } from './issue';
import { IssueRepository } from './issue.repository';
import { LetterBody, type LetterCard } from './letter-body.policy';

/** 모집단 해시의 재료 (그 회차를 찾은 규칙 · 가중치 판) */
export interface FoundWith {
  readonly weightsSeq: number;
  readonly rulesDigest: string;
}

// 회차의 글 세우기 · 보내기 줄 만들기 (docs/검색.md 13d). 부르는 쪽의 트랜잭션에서 (UseCharge와 같은 방식).
// 목록 · 일정은 서버가 카드로 바로 쓰고 (토큰 0), 뉴스레터는 실을 카드만으로 모집단을 남기고 글 일(search_write)을 맡긴다:
// 같은 모집단의 글이 이미 있으면 그 글, 도는 글 일이 있으면 그 글 일을 기다리고, 공간의 하루 글 일 한도에 닿으면 목록으로
export class IssueCompose {
  constructor(
    private readonly tx: Sql,
    private readonly spaceId: string,
  ) {}

  /** 실을 카드가 정해진 회차의 글을 세운다 (ready 또는 writing) */
  async compose(
    issue: Issue,
    cards: readonly LetterCard[],
    found: FoundWith,
    now: Date,
  ): Promise<void> {
    const { q, key, format } = issue.stream;
    const slot = issue.slot;
    issue.carry(cards.map((c) => c.id));
    if (format === 'list' || format === 'calendar') {
      const md = format === 'list' ? LetterBody.list(q, cards) : LetterBody.calendar(q, cards);
      issue.ready(LetterBody.subject(q, slot), md, null, '');
      return;
    }
    const hash = Population.hash(cards, [], found.weightsSeq, found.rulesDigest, null);
    await new SearchRecordRepository(this.tx).keepPopulation(this.spaceId, {
      hash,
      cardIds: cards.map((c) => c.id),
      weightsSeq: found.weightsSeq,
      rulesDigest: found.rulesDigest,
      trialId: null,
      topSize: cards.length,
    });
    const cached = await new ArticleRepository(this.tx).cached(this.spaceId, key, hash);
    if (cached) return this.fromArticle(issue, cached.id, cards);
    const writes = new WriteRepository(this.tx);
    const running = await writes.running(this.spaceId, key, hash, now);
    if (running) return issue.writeWith(running.id);
    const daily = (await new QuotaRepository(this.tx).numbers(this.spaceId)).spaceDaily;
    if ((await writes.openedToday(this.spaceId, now)) >= daily)
      return issue.ready(
        LetterBody.subject(q, slot),
        LetterBody.list(q, cards),
        null,
        'write_failed',
      );
    const write = Write.open(
      { spaceId: this.spaceId, key, populationHash: hash, baseArticleId: null, readerId: null },
      now,
    );
    await writes.save(write);
    issue.writeWith(write.id);
  }

  /** 글 일이 끝났는지 본다: 끝났으면 그 글로, 실패했으면 목록으로 ready. 아직이면 그대로 */
  async settle(issue: Issue, now: Date): Promise<void> {
    const writeId = issue.writeId;
    if (writeId === null) return;
    const writes = new WriteRepository(this.tx);
    const write = await writes.lock(this.spaceId, writeId);
    if (write.overdue(now)) {
      write.expire(now);
      await writes.save(write);
    }
    const cards = await new IssueRepository(this.tx).cards(issue.cardIds);
    if (write.status === 'done' && write.articleId !== null)
      return this.fromArticle(issue, write.articleId, cards);
    if (write.status === 'failed') {
      const { q } = issue.stream;
      issue.ready(
        LetterBody.subject(q, issue.slot),
        LetterBody.list(q, cards),
        null,
        'write_failed',
      );
    }
  }

  /** 보내기 줄: 이 흐름의 살아 있는 구독마다 하나 (요청 글은 그 수집의 구독만) */
  async release(issue: Issue, now: Date): Promise<number> {
    issue.release();
    const subs = await new IssueRepository(this.tx).subscribers(issue);
    const repo = new DeliveryRepository(this.tx);
    for (const s of subs)
      await repo.keep(
        Delivery.open(
          { spaceId: this.spaceId, issueId: issue.id, subscriptionId: s.id, readerId: s.reader_id },
          now,
        ),
      );
    return subs.length;
  }

  private async fromArticle(
    issue: Issue,
    articleId: string,
    cards: readonly LetterCard[],
  ): Promise<void> {
    const body = await new IssueRepository(this.tx).articleBody(this.spaceId, articleId);
    const { title, markdown } = LetterBody.article(body, cards);
    const { q } = issue.stream;
    const subject = title || LetterBody.subject(q, issue.slot);
    issue.ready(subject, markdown, articleId, '');
  }
}
