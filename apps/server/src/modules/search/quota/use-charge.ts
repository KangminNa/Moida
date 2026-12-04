import type { Sql } from '../../platform';
import { QuotaRules } from './quota.policy';
import { QuotaRepository } from './quota.repository';
import { Use } from './use';
import { UseRepository } from './use.repository';

// 한 번 세기 (docs/검색.md 13b): 글을 받은 검색 하나를 그 사람의 몫에서 뺀다. 부르는 쪽의 트랜잭션에서 (AgentEdit과 같은 방식).
// 검색이 캐시 글을 줄 때와 에이전트가 글을 저장할 때(그 글 일을 연 사람) 같은 길을 지난다. 같은 주 · 같은 질문은 한 번만
export class UseCharge {
  constructor(
    private readonly tx: Sql,
    private readonly spaceId: string,
  ) {}

  /**
   * 이 사람이 이 질문으로 이번 주에 낼 몫. 이미 셌으면 'counted', 남은 것이 없으면 null.
   * skipWrite: 지금 끝내는 글 일 (미리 잡은 몫에서 뺀다)
   */
  async payable(
    readerId: string,
    key: string,
    now: Date,
    skipWrite: string | null = null,
  ): Promise<'free' | 'weekly' | 'counted' | null> {
    const uses = new UseRepository(this.tx);
    await uses.lockReader(readerId);
    if (await uses.counted(readerId, key, QuotaRules.weekStart(now))) return 'counted';
    const n = await new QuotaRepository(this.tx).numbers(this.spaceId);
    return QuotaRules.payWith(QuotaRules.left(n, await uses.counts(readerId, now, skipWrite)));
  }

  /** 센다 (이미 셌으면 그대로) */
  async charge(
    readerId: string,
    key: string,
    articleId: string,
    paidBy: 'free' | 'weekly',
    now: Date,
  ): Promise<void> {
    const use = Use.record(
      {
        spaceId: this.spaceId,
        readerId,
        key,
        articleId,
        paidBy,
        weekStart: QuotaRules.weekStart(now),
      },
      now,
    );
    await new UseRepository(this.tx).keep(use);
  }
}
