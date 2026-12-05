import { TableRepository } from '../../platform';
import { issueImages, issues } from '../search.schema';
import type { IssueImageNew, IssueRow, SubscriptionRow } from '../search.tables';
import { Issue, type Stream } from './issue';
import type { LetterCard } from './letter-body.policy';
import { LetterClock } from './letter-clock.policy';

// search.issues ↔ Issue
export class IssueRepository extends TableRepository<IssueRow, Issue> {
  protected readonly table = issues;
  protected readonly noun = '회차';

  protected toEntity(row: IssueRow): Issue {
    return Issue.restore(row);
  }

  /** 흐름 하나를 줄 세운다 (두 반복 작업이 같은 회차를 둘 만들지 않게) */
  async lockStream(spaceId: string, stream: Stream, slot: string): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.issues:${spaceId}:${stream.key}:${stream.cadence}:${stream.format}:${slot}`}, 0))`;
  }

  /** 그날의 회차 (잠금) */
  ofSlot(spaceId: string, stream: Stream, slot: string): Promise<Issue | null> {
    return this.findOne(
      {
        space_id: spaceId,
        key: stream.key,
        cadence: stream.cadence,
        format: stream.format,
        slot,
        origin: 'search',
      },
      { lock: true },
    );
  }

  /** 작업장 발행 계획 하나가 만든 회차 (작업장 W4c) */
  ofOrigin(spaceId: string, publishId: string): Promise<Issue | null> {
    return this.findOne({ space_id: spaceId, origin_ref: publishId });
  }

  /** 발행분 회차의 그림 (추가만) */
  async addImages(rows: readonly IssueImageNew[]): Promise<void> {
    await this.insertRows(issueImages, [...rows]);
  }

  /** 이 흐름이 지난 30일 회차에 이미 실은 카드 */
  async seenCards(spaceId: string, stream: Stream, now: Date): Promise<Set<string>> {
    const rows = await this.sql<{ id: string }[]>`
      SELECT DISTINCT unnest(card_ids) AS id FROM search.issues
      WHERE space_id = ${spaceId} AND key = ${stream.key} AND cadence = ${stream.cadence}
        AND format = ${stream.format} AND status IN ('ready', 'sending', 'sent')
        AND created_at >= ${LetterClock.seenSince(now)}`;
    return new Set(rows.map((r) => r.id));
  }

  /** 이 상태의 회차들 (잠그지 않음, 반복 작업이 하나씩 다시 잠근다) */
  async idsIn(spaceId: string, status: IssueRow['status']): Promise<string[]> {
    const rows = await this.sql<{ id: string }[]>`
      SELECT id FROM search.issues WHERE space_id = ${spaceId} AND status = ${status}
      ORDER BY created_at LIMIT 200`;
    return rows.map((r) => r.id);
  }

  /** 회차에 실을 카드 (주어진 차례대로) */
  async cards(ids: readonly string[]): Promise<LetterCard[]> {
    if (ids.length === 0) return [];
    const rows = await this.sql<LetterCard[]>`
      SELECT id, title, line, url, source_name, category, starts_on, ends_on
      FROM search.cards WHERE id = ANY(${ids as string[]})`;
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  /** 글 일이 쓴 글의 본문 */
  async articleBody(spaceId: string, articleId: string): Promise<unknown> {
    const [row] = await this.sql<{ body: unknown }[]>`
      SELECT body FROM search.articles WHERE space_id = ${spaceId} AND id = ${articleId}`;
    return row?.body ?? null;
  }

  /** 이 회차를 받을 살아 있는 구독: 되풀이는 같은 흐름, 요청 글은 같은 질문의 끝난 수집을 기다리던 구독 */
  subscribers(issue: Issue): Promise<Pick<SubscriptionRow, 'id' | 'reader_id'>[]> {
    const { key, cadence, format } = issue.stream;
    return cadence === 'once'
      ? this.sql<Pick<SubscriptionRow, 'id' | 'reader_id'>[]>`
          SELECT id, reader_id FROM search.subscriptions
          WHERE space_id = ${issue.spaceId} AND key = ${key} AND cadence = 'once' AND status = 'active'
            AND collect_id IN (SELECT id FROM search.collects WHERE status <> 'collecting')`
      : this.sql<Pick<SubscriptionRow, 'id' | 'reader_id'>[]>`
          SELECT id, reader_id FROM search.subscriptions
          WHERE space_id = ${issue.spaceId} AND key = ${key} AND cadence = ${cadence}
            AND format = ${format} AND status = 'active'`;
  }
}
