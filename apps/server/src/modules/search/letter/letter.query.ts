import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, LetterMail, NotFound } from '../../platform';
import { QuotaQuery } from '../quota/quota.query';
import { issues } from '../search.schema';
import type { IssueRow, SubscriptionRow } from '../search.tables';
import type { Stream } from './issue';
import type { IssueIdInput, IssueListInput } from './letter.input';
import { IssueDetailView, IssueListView, IssueView } from './letter.view';

// 구독 메일 읽기 (docs/검색.md 13d): 관리자의 회차 목록 · 미리 보기, 반복 작업이 볼 것(공간 · 때가 된 흐름)
@Injectable()
export class LetterQuery extends BaseQuery {
  private static readonly LIST = 100;

  constructor(
    db: Database,
    private readonly quota: QuotaQuery,
    private readonly mail: LetterMail,
  ) {
    super(db);
  }

  /** 회차 목록 (관리자) */
  async list(actor: Actor, req: IssueListInput): Promise<IssueListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const status = req.status === null ? this.sql`` : this.sql`AND i.status = ${req.status}`;
    const rows = await this.sql<(IssueRow & { readers: number; sent: number; failed: number })[]>`
      SELECT i.*,
        (SELECT count(*)::int FROM search.deliveries d WHERE d.issue_id = i.id) AS readers,
        (SELECT count(*)::int FROM search.deliveries d WHERE d.issue_id = i.id AND d.status = 'sent') AS sent,
        (SELECT count(*)::int FROM search.deliveries d WHERE d.issue_id = i.id AND d.status = 'failed') AS failed
      FROM search.issues i WHERE i.space_id = ${spaceId} ${status}
      ORDER BY i.created_at DESC LIMIT ${LetterQuery.LIST}`;
    const [count] = await this.sql<{ n: number }[]>`
      SELECT count(DISTINCT reader_id)::int AS n FROM search.subscriptions
      WHERE space_id = ${spaceId} AND status = 'active'`;
    const n = await this.quota.numbers(spaceId);
    return new IssueListView(
      rows.map((r) => new IssueView(r, { readers: r.readers, sent: r.sent, failed: r.failed })),
      n.lettersAuto,
      this.mail.ready(),
      count?.n ?? 0,
    );
  }

  /** 회차 하나 (관리자): 제목 · 본문 미리 보기 */
  async get(actor: Actor, req: IssueIdInput): Promise<IssueDetailView> {
    actor.assertOwner();
    const row = await this.row(issues, { space_id: actor.requireSpace(), id: req.id });
    if (!row) throw new NotFound('없는 회차예요');
    return new IssueDetailView(new IssueView(row), row.markdown);
  }

  /** 구독 메일 · 수집이 할 일이 있는 공간 */
  async spaces(actor: Actor): Promise<string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<{ space_id: string }[]>`
      SELECT space_id FROM search.subscriptions WHERE status = 'active'
      UNION SELECT space_id FROM search.issues WHERE status IN ('collecting', 'writing', 'ready', 'sending')
      UNION SELECT space_id FROM search.collects WHERE status = 'collecting'
      UNION SELECT space_id FROM search.topics WHERE status = 'active'`;
    return rows.map((r) => r.space_id);
  }

  /** 때가 된 흐름 중 아직 그날 회차가 없는 것 (살아 있는 되풀이 구독의 질문 열쇠 · 때 · 모양) */
  async dueStreams(
    actor: Actor,
    spaceId: string,
    cadence: 'daily' | 'weekly',
    slot: string,
  ): Promise<Stream[]> {
    actor.assertOwnerOrSystem();
    return this.sql<
      (Pick<SubscriptionRow, 'q' | 'key' | 'format'> & { cadence: 'daily' | 'weekly' })[]
    >`
      SELECT DISTINCT ON (s.key, s.format) s.q, s.key, s.cadence, s.format
      FROM search.subscriptions s
      WHERE s.space_id = ${spaceId} AND s.status = 'active' AND s.cadence = ${cadence}
        AND NOT EXISTS (SELECT 1 FROM search.issues i
          WHERE i.space_id = s.space_id AND i.key = s.key AND i.cadence = s.cadence
            AND i.format = s.format AND i.slot = ${slot} AND i.origin = 'search')
      ORDER BY s.key, s.format, s.created_at`;
  }

  /** 오늘 매일 수집이 아직 도는가 (회차는 08:00까지 기다린다) */
  async dailyCollecting(actor: Actor, spaceId: string, slot: string): Promise<boolean> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM search.collects
      WHERE space_id = ${spaceId} AND why = 'daily' AND slot = ${slot} AND status = 'collecting'`;
    return (row?.n ?? 0) > 0;
  }

  /** 수집이 끝나 다시 찾을 요청 글 회차 */
  async collected(actor: Actor, spaceId: string): Promise<string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<{ id: string }[]>`
      SELECT i.id FROM search.issues i JOIN search.collects c ON c.id = i.collect_id
      WHERE i.space_id = ${spaceId} AND i.status = 'collecting' AND c.status <> 'collecting'
      ORDER BY i.created_at LIMIT 50`;
    return rows.map((r) => r.id);
  }

  /** 이 상태의 회차 id (반복 작업이 하나씩 잠가 본다) */
  async idsIn(actor: Actor, spaceId: string, status: IssueRow['status']): Promise<string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.rows(
      issues,
      { space_id: spaceId, status },
      { columns: ['id'], order: ['created_at'], limit: 200 },
    );
    return rows.map((r) => r.id);
  }
}
