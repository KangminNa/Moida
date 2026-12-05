import {
  BaseEntity,
  type LetterMail,
  type PublishOrder,
  type PublishPlace,
  type PublishProgress,
  RuleViolation,
  type SecretBox,
  type Sql,
} from '../../platform';
import type { IssueRow, SubscriptionRow } from '../search.tables';
import { Issue, type Stream } from './issue';
import { IssueRepository } from './issue.repository';
import { IssueCompose } from './issue-compose';
import { LetterClock } from './letter-clock.policy';
import { LetterImageToken } from './letter-image-token.policy';

/** 보낼 곳의 열쇠: 때|모양|질문 열쇠 */
type PlaceKey = Pick<Stream, 'cadence' | 'format' | 'key'>;

// 작업장 발행분을 구독 메일 흐름의 회차로 받는다 (작업장 W4c, docs/작업장.md 15.3, platform Publishers의 대상 letter).
// workshop이 관리자 승인을 본 트랜잭션에서 부른다. 보낼 곳은 되풀이 구독(매일 · 매주)의 흐름이고, 받는 사람은 그 흐름을 구독한 사람만.
// 회차는 계획마다 하나(origin_ref)라 같은 계획을 두 번 받아도 하나다. 카드를 싣지 않고 바로 보낸다(release): 승인이 곧 보내기.
// 카드뉴스의 장은 issue_images에 같은 파일 해시로 두고 본문 끝에 서명한 링크로 싣는다 (메일 플러그인은 그림을 링크로 그린다).
// 회차 · 보내기 줄 · 그림을 함께 쓰는 한 곳이다 (IssueCompose와 같은 예외, search/CLAUDE.md)
export class LetterPublish {
  private static readonly PLACES_MAX = 200;
  private static readonly CADENCE: Record<'daily' | 'weekly', string> = {
    daily: '매일',
    weekly: '매주 금요일',
  };
  private static readonly FORMAT: Record<IssueRow['format'], string> = {
    newsletter: '정리한 글',
    list: '자료 목록',
    calendar: '날짜순 달력',
  };

  constructor(
    private readonly tx: Sql,
    private readonly box: SecretBox,
    private readonly mail: LetterMail,
  ) {}

  /** 보낼 수 있는 흐름: 살아 있는 되풀이 구독을 흐름마다 묶어 받는 사람 수와 */
  async places(spaceId: string): Promise<PublishPlace[]> {
    const rows = await this.tx<(PlaceKey & Pick<SubscriptionRow, 'q'> & { readers: number })[]>`
      SELECT key, cadence, format, min(q) AS q, count(DISTINCT reader_id)::int AS readers
      FROM search.subscriptions
      WHERE space_id = ${spaceId} AND status = 'active' AND cadence IN ('daily', 'weekly')
      GROUP BY key, cadence, format
      ORDER BY count(DISTINCT reader_id) DESC, min(q) LIMIT ${LetterPublish.PLACES_MAX}`;
    return rows.map((r) => ({
      ref: LetterPublish.ref(r),
      label: `"${r.q}" · ${LetterPublish.CADENCE[r.cadence as 'daily' | 'weekly']} · ${LetterPublish.FORMAT[r.format]}`,
      readers: r.readers,
    }));
  }

  /** 승인한 발행 한 건을 회차로. 받는 사람이 없으면 422 no_readers, 메일을 보낼 수 없으면 422 mail_closed */
  async queue(order: PublishOrder, now: Date): Promise<{ ref: string; readers: number }> {
    this.mail.assertReady();
    const repo = new IssueRepository(this.tx);
    const before = await repo.ofOrigin(order.spaceId, order.publishId);
    if (before) return { ref: before.id, readers: await this.readersOf(before.id) };
    const stream = await this.stream(order.spaceId, order.place);
    const slot = LetterClock.slot(now);
    const issue = Issue.published(
      stream,
      order.spaceId,
      slot,
      order.publishId,
      order.subject,
      order.markdown,
      now,
    );
    if (order.images.length > 0) issue.withImages(this.imageLinks(issue.id, order.images.length));
    await repo.save(issue);
    if (order.images.length > 0)
      await repo.addImages(
        order.images.map((img, i) => ({
          id: BaseEntity.newId(),
          issue_id: issue.id,
          page: i + 1,
          blob_hash: img.hash,
          width: img.width,
          height: img.height,
        })),
      );
    const readers = await new IssueCompose(this.tx, order.spaceId).release(issue, now);
    if (readers === 0)
      throw new RuleViolation('이 흐름을 구독한 사람이 없어요').because('no_readers');
    await repo.save(issue);
    return { ref: issue.id, readers };
  }

  /** 보낸 회차들의 지금 (수만) */
  async progress(spaceId: string, refs: readonly string[]): Promise<Map<string, PublishProgress>> {
    const rows = await this.tx<
      { id: string; status: string; readers: number; sent: number; failed: number }[]
    >`
      SELECT i.id, i.status,
        count(d.id)::int AS readers,
        count(d.id) FILTER (WHERE d.status = 'sent')::int AS sent,
        count(d.id) FILTER (WHERE d.status = 'failed')::int AS failed
      FROM search.issues i LEFT JOIN search.deliveries d ON d.issue_id = i.id
      WHERE i.space_id = ${spaceId} AND i.id = ANY(${refs as string[]}::uuid[])
      GROUP BY i.id, i.status`;
    return new Map(
      rows.map((r) => [
        r.id,
        { status: r.status, readers: r.readers, sent: r.sent, failed: r.failed },
      ]),
    );
  }

  /** 열쇠 → 흐름 (살아 있는 되풀이 구독이 있어야). 없으면 422 no_place */
  private async stream(spaceId: string, place: string): Promise<Stream> {
    const key = LetterPublish.parse(place);
    const [row] = key
      ? await this.tx<Pick<SubscriptionRow, 'q'>[]>`
          SELECT q FROM search.subscriptions
          WHERE space_id = ${spaceId} AND key = ${key.key} AND cadence = ${key.cadence}
            AND format = ${key.format} AND status = 'active'
          ORDER BY created_at LIMIT 1`
      : [];
    if (!key || !row)
      throw new RuleViolation('지금 보낼 수 있는 흐름이 아니에요').because('no_place');
    return { q: row.q, ...key };
  }

  private async readersOf(issueId: string): Promise<number> {
    const [row] = await this.tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM search.deliveries WHERE issue_id = ${issueId}`;
    return row?.n ?? 0;
  }

  /** 장마다 서명한 링크 (메일에는 "그림: n장" 링크로 보인다) */
  private imageLinks(issueId: string, pages: number): string {
    const tokens = new LetterImageToken(this.box);
    return Array.from(
      { length: pages },
      (_, i) =>
        `- [${i + 1}장](${this.mail.link(`/api/letter-images/${tokens.sign(issueId, i + 1)}`)})`,
    ).join('\n');
  }

  static ref(key: PlaceKey): string {
    return `${key.cadence}|${key.format}|${key.key}`;
  }

  private static parse(place: string): PlaceKey | null {
    const [cadence = '', format = '', ...rest] = place.split('|');
    const key = rest.join('|');
    if (cadence !== 'daily' && cadence !== 'weekly') return null;
    if (format !== 'newsletter' && format !== 'list' && format !== 'calendar') return null;
    return key ? { cadence, format, key } : null;
  }
}
