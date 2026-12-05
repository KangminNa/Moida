import { BaseEntity, DomainEvent, RuleViolation, TableEntity } from '../../platform';
import type { IssueNew, IssueRow } from '../search.tables';
import { IssueView } from './letter.view';

/** 흐름 하나: 질문 열쇠 · 때 · 모양 */
export interface Stream {
  readonly q: string;
  readonly key: string;
  readonly cadence: IssueRow['cadence'];
  readonly format: IssueRow['format'];
}

// 회차 (search.issues, docs/검색.md 13d): 흐름 하나의 그날 한 통. 지난 30일 회차 뒤에 새로 생긴 카드만 싣는다.
//   collecting(요청 글의 수집을 기다림) → writing(뉴스레터 글 일) → ready → sending → sent, 새 카드가 없으면 skipped(no_news)
// ready는 관리자의 보내기를 기다린다. 자동 보내기(quota.letters_auto)가 켜져 있으면 서버가 바로 sending으로 (원칙 7의 예외).
// 뉴스레터의 글 일이 실패하면 목록으로 바꿔 싣는다 (write_failed). 요청 글이 자료를 찾지 못하면 그 안내 한 통 (not_found)
export class Issue extends TableEntity<IssueRow, IssueNew> {
  static readonly READY = 'search.issue.ready';

  static open(stream: Stream, spaceId: string, slot: string, now: Date): Issue {
    return new Issue(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        q: stream.q,
        key: stream.key,
        cadence: stream.cadence,
        format: stream.format,
        slot,
        status: 'ready',
        reason: '',
        card_ids: [],
        collect_id: null,
        write_id: null,
        article_id: null,
        subject: '',
        markdown: '',
        created_at: now,
        sent_at: null,
      },
      true,
    );
  }

  /**
   * 작업장의 발행분 (작업장 W4c, docs/작업장.md 15.3): 관리자가 승인한 계획 하나가 그 흐름의 회차 하나가 된다.
   * 카드를 싣지 않고, 그날 흐름의 회차와 따로 선다 (origin workshop). 승인이 곧 보내기라 서비스가 바로 release한다
   */
  static published(
    stream: Stream,
    spaceId: string,
    slot: string,
    publishId: string,
    subject: string,
    markdown: string,
    now: Date,
  ): Issue {
    const issue = Issue.open(stream, spaceId, slot, now);
    issue.put('origin', 'workshop');
    issue.put('origin_ref', publishId);
    issue.put('subject', subject.slice(0, 200));
    issue.put('markdown', markdown.slice(0, 20_000));
    return issue;
  }

  /** 발행분 본문 끝에 그림 링크를 붙인다 (카드뉴스의 장) */
  withImages(links: string): void {
    this.put('markdown', `${this.row.markdown}\n\n${links}`.slice(0, 20_000));
  }

  static restore(row: IssueRow): Issue {
    return new Issue(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get stream(): Stream {
    const r = this.row;
    return { q: r.q, key: r.key, cadence: r.cadence, format: r.format };
  }

  get slot(): string {
    return this.row.slot;
  }

  get status(): IssueRow['status'] {
    return this.row.status;
  }

  get cardIds(): readonly string[] {
    return this.row.card_ids;
  }

  get articleId(): string | null {
    return this.row.article_id;
  }

  get writeId(): string | null {
    return this.row.write_id;
  }

  get collectId(): string | null {
    return this.row.collect_id;
  }

  /** 실을 카드를 정했다 */
  carry(cardIds: readonly string[]): void {
    this.put('card_ids', [...cardIds]);
  }

  /**
   * 요청 글의 수집이 끝나기를 기다린다. 같은 날 같은 질문의 요청 글 회차가 이미 있으면 새 수집으로 다시 연다
   * (보낸 구독은 done이라 다시 받지 않는다). 보내는 중이면 409
   */
  waitFor(collectId: string): void {
    if (this.row.status === 'sending')
      throw new RuleViolation('같은 질문의 글을 보내는 중이에요. 잠시 뒤 다시 해 주세요');
    this.put('collect_id', collectId);
    this.put('status', 'collecting');
    this.put('reason', '');
    this.put('card_ids', []);
    this.put('write_id', null);
    this.put('article_id', null);
    this.put('subject', '');
    this.put('markdown', '');
    this.put('sent_at', null);
  }

  /** 뉴스레터 글 일을 맡겼다 */
  writeWith(writeId: string): void {
    this.put('write_id', writeId);
    this.put('status', 'writing');
  }

  /** 보낼 글이 섰다: 관리자의 보내기를 기다린다 (알림) */
  ready(
    subject: string,
    markdown: string,
    articleId: string | null,
    reason: '' | 'write_failed' | 'not_found',
  ): void {
    this.put('subject', subject.slice(0, 200));
    this.put('markdown', markdown.slice(0, 20_000));
    this.put('article_id', articleId);
    this.put('reason', reason);
    this.put('status', 'ready');
    this.record(
      new DomainEvent(Issue.READY, 1, this.row.space_id, {
        issueId: this.id,
        q: this.row.q,
        cadence: this.row.cadence,
      }),
    );
  }

  /** 보내지 않는다 (새 카드 없음 · 관리자가 건너뜀) */
  skip(reason: 'no_news' | 'by_owner'): void {
    if (this.row.status === 'sending' || this.row.status === 'sent')
      throw new RuleViolation('이미 보낸 회차예요').because('not_ready');
    this.put('reason', reason);
    this.put('status', 'skipped');
  }

  /** 보내기 시작 (보내기 줄은 서비스가 만든다). ready가 아니면 422 not_ready */
  release(): void {
    if (this.row.status !== 'ready')
      throw new RuleViolation('보낼 수 있는 회차가 아니에요').because('not_ready');
    this.put('status', 'sending');
  }

  /** 모든 보내기 줄이 끝났다 */
  sent(now: Date): void {
    if (this.row.status !== 'sending') return;
    this.put('status', 'sent');
    this.put('sent_at', now);
  }

  view(): IssueView {
    return new IssueView(this.row);
  }
}
