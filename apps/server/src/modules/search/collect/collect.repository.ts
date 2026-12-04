import { Rule, TableRepository } from '../../platform';
import { QuotaRules } from '../quota/quota.policy';
import { collects } from '../search.schema';
import type { CollectRow } from '../search.tables';
import { Collect } from './collect';

// search.collects ↔ Collect. 수집이 넣은 카드 수도 여기서 센다 (cards.collect_id)
export class CollectRepository extends TableRepository<CollectRow, Collect> {
  protected readonly table = collects;
  protected readonly noun = '수집';

  protected toEntity(row: CollectRow): Collect {
    return Collect.restore(row);
  }

  /** 칸 · 열쇠 하나를 줄 세운다 (도는 수집 · 매일 수집이 둘 생기지 않게) */
  async lockCell(spaceId: string, topicId: string | null, key: string): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.collects:${spaceId}:${topicId ?? `key:${key}`}`}, 0))`;
  }

  /** 이 칸 · 열쇠에 도는 수집 (잠금). 시간이 지난 것은 failed로 적고 null */
  async running(
    spaceId: string,
    topicId: string | null,
    key: string,
    now: Date,
  ): Promise<Collect | null> {
    const found =
      topicId === null
        ? await this.findOne(
            { space_id: spaceId, key, topic_id: null, status: 'collecting' },
            { lock: true },
          )
        : await this.findOne(
            { space_id: spaceId, topic_id: topicId, status: 'collecting' },
            { lock: true },
          );
    if (!found?.overdue(now)) return found;
    found.expire(await this.cardsOf(found.id), now);
    await this.save(found);
    return null;
  }

  /** 오늘(Asia/Seoul) 공간에서 연 수집 수: 매일 · 요청 */
  async openedToday(spaceId: string, now: Date): Promise<{ daily: number; request: number }> {
    const [row] = await this.sql<{ daily: number; request: number }[]>`
      SELECT count(*) FILTER (WHERE why = 'daily')::int AS daily,
             count(*) FILTER (WHERE why = 'request')::int AS request
      FROM search.collects WHERE space_id = ${spaceId} AND created_at >= ${QuotaRules.dayStart(now)}`;
    return { daily: row?.daily ?? 0, request: row?.request ?? 0 };
  }

  /** 이 칸 · 열쇠의 오늘 매일 수집이 이미 있는가 */
  dailyDone(spaceId: string, topicId: string | null, key: string, slot: string): Promise<boolean> {
    return topicId === null
      ? this.exists(collects, { space_id: spaceId, key, topic_id: null, why: 'daily', slot })
      : this.exists(collects, { space_id: spaceId, topic_id: topicId, why: 'daily', slot });
  }

  /** 이 수집이 넣은 카드 수 */
  async cardsOf(collectId: string): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM search.cards WHERE collect_id = ${collectId}`;
    return row?.n ?? 0;
  }

  /** 시간이 지난 수집 (잠금) */
  overdue(spaceId: string, now: Date): Promise<Collect[]> {
    return this.find(
      {
        space_id: spaceId,
        status: 'collecting',
        created_at: Rule.before(new Date(now.getTime() - Collect.LIMIT_MS)),
      },
      { lock: true },
    );
  }
}
