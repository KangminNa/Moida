import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database } from '../../platform';
import { SearchInput } from '../query/search.input';
import { SearchQuery } from '../query/search.query';
import { QuotaRepository } from '../quota/quota.repository';
import { Issue, type Stream } from './issue';
import { IssueRepository } from './issue.repository';
import { IssueCompose } from './issue-compose';
import type { IssueIdInput } from './letter.input';
import type { IssueView } from './letter.view';
import { LetterBody } from './letter-body.policy';

// 구독 메일의 회차 쓰기 (docs/검색.md 13d). 관리자: 보내기 · 건너뛰기. 서버(SearchLetterJob): 회차 만들기 · 글 일 보기 ·
// 요청 글의 수집 뒤 다시 찾기 · 자동 보내기. 회차는 글 일 · 모집단 · 보내기 줄을 함께 쓰는 한 곳이라
// 그 묶음들의 Repository를 IssueCompose로 함께 쓴다 (search/CLAUDE.md의 예외). 모집단은 트랜잭션 밖에서 정한다
@Injectable()
export class LetterService extends BaseService {
  /** 회차 한 통에 싣는 카드 수 */
  static readonly CARDS_MAX = 30;

  constructor(
    db: Database,
    private readonly searches: SearchQuery,
  ) {
    super(db);
  }

  /** 관리자가 보낸다 (ready만, 아니면 422 not_ready) */
  send(actor: Actor, req: IssueIdInput): Promise<IssueView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new IssueRepository(tx);
      const issue = await repo.lock(spaceId, req.id);
      await new IssueCompose(tx, spaceId).release(issue, new Date());
      await repo.save(issue);
      return issue.view();
    });
  }

  /** 관리자가 건너뛴다 (보내기 전만) */
  skip(actor: Actor, req: IssueIdInput): Promise<IssueView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new IssueRepository(tx);
      const issue = await repo.lock(spaceId, req.id);
      issue.skip('by_owner');
      await repo.save(issue);
      return issue.view();
    });
  }

  /** 흐름의 그날 회차를 만든다 (없을 때만). 지난 30일 회차에 실은 카드는 빼고, 새 카드가 없으면 skipped */
  async open(
    actor: Actor,
    spaceId: string,
    stream: Stream,
    slot: string,
    now: Date,
  ): Promise<void> {
    actor.assertOwnerOrSystem();
    const found = await this.find(spaceId, stream.q, now);
    await this.transaction(async (tx) => {
      const repo = new IssueRepository(tx);
      await repo.lockStream(spaceId, stream, slot);
      if (await repo.ofSlot(spaceId, stream, slot)) return;
      const issue = Issue.open(stream, spaceId, slot, now);
      const seen = await repo.seenCards(spaceId, stream, now);
      const fresh = (await repo.cards(found.ids))
        .filter((c) => !seen.has(c.id))
        .slice(0, LetterService.CARDS_MAX);
      if (fresh.length === 0) issue.skip('no_news');
      else await new IssueCompose(tx, spaceId).compose(issue, fresh, found, now);
      await repo.save(issue);
    });
  }

  /** 요청 글: 수집이 끝났으니 다시 찾아 글을 세운다. 그래도 없으면 "찾지 못했어요" 한 통 */
  async afterCollect(actor: Actor, spaceId: string, issueId: string, now: Date): Promise<void> {
    actor.assertOwnerOrSystem();
    const q = await this.transaction(
      async (tx) => (await new IssueRepository(tx).load(spaceId, issueId)).stream.q,
    );
    const found = await this.find(spaceId, q, now);
    await this.transaction(async (tx) => {
      const repo = new IssueRepository(tx);
      const issue = await repo.lock(spaceId, issueId);
      if (issue.status !== 'collecting') return;
      const cards = (await repo.cards(found.ids)).slice(0, LetterService.CARDS_MAX);
      if (cards.length === 0)
        issue.ready(
          LetterBody.subject(q, issue.slot, 'not_found'),
          LetterBody.notFound(q),
          null,
          'not_found',
        );
      else await new IssueCompose(tx, spaceId).compose(issue, cards, found, now);
      await repo.save(issue);
    });
  }

  /** 글 일을 기다리는 회차: 끝났으면 ready로 */
  async settle(actor: Actor, spaceId: string, issueId: string, now: Date): Promise<void> {
    actor.assertOwnerOrSystem();
    await this.transaction(async (tx) => {
      const repo = new IssueRepository(tx);
      const issue = await repo.lock(spaceId, issueId);
      if (issue.status !== 'writing') return;
      await new IssueCompose(tx, spaceId).settle(issue, now);
      await repo.save(issue);
    });
  }

  /** 자동 보내기가 켜져 있으면 ready 회차를 보낸다 (원칙 7의 예외, 2026-12-04). 보낸 회차 수 */
  async autoRelease(actor: Actor, spaceId: string, now: Date): Promise<number> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      if (!(await new QuotaRepository(tx).numbers(spaceId)).lettersAuto) return 0;
      const repo = new IssueRepository(tx);
      let released = 0;
      for (const id of await repo.idsIn(spaceId, 'ready')) {
        const issue = await repo.lock(spaceId, id);
        if (issue.status !== 'ready') continue;
        await new IssueCompose(tx, spaceId).release(issue, now);
        await repo.save(issue);
        released++;
      }
      return released;
    });
  }

  /** 질문을 지금 판으로 다시 찾는다 (모집단: 위 + 관련) */
  private async find(spaceId: string, q: string, now: Date) {
    const set = await this.searches.ruleSet(spaceId);
    const found = await this.searches.collect(
      spaceId,
      SearchInput.from({ q, limit: SearchInput.LIMIT_MAX }),
      now,
      set,
    );
    return {
      ids: [...found.top, ...found.related].map((s) => s.card.id),
      weightsSeq: found.weightsSeq,
      rulesDigest: found.reading.rulesDigest,
    };
  }
}
