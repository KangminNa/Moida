import { BaseEntity, Conflict, RuleViolation, TableEntity, ValueList } from '../../platform';
import { HubGrant } from '../grant/hub-grant';
import {
  SHARE_REQUEST_HAND,
  SHARE_REQUEST_MODE,
  SHARE_REQUEST_TERM,
  type ShareRequestNew,
  type ShareRequestRow,
} from '../hub.tables';

/** 원하는 것 (손 · 대상 · 모드 · 얼마나 · 까닭) */
export interface ShareWish {
  readonly hand: string;
  readonly target: string;
  readonly mode: string;
  readonly term: string;
  readonly reason: string;
}

// 허락 요청 하나 (hub.share_requests, O5b 2026-12-23, docs/팀.md 7장): draft(Moda가 필요하다고 알림) → 사람이 눌러 asked →
// 컴퓨터의 주인이 allowed · denied. closed는 거둔 것(다시 요청함 · 팀에서 나감). 끝난 요청은 바뀌지 않는다
export class ShareRequest extends TableEntity<ShareRequestRow, ShareRequestNew> {
  static readonly REASON_MAX = 300;

  static open(
    spaceId: string,
    hubId: string,
    personId: string | null,
    wish: ShareWish,
    from: { readonly status: 'draft' | 'asked'; readonly chatId: string | null },
  ): ShareRequest {
    const { hand, mode, term } = wish;
    if (!ValueList.has(SHARE_REQUEST_HAND, hand))
      throw new RuleViolation(`${SHARE_REQUEST_HAND.join(' · ')} 중 하나예요: ${hand}`);
    if (!ValueList.has(SHARE_REQUEST_MODE, mode))
      throw new RuleViolation(`모르는 권한이에요: ${mode}`);
    return new ShareRequest(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        hub_id: hubId,
        person_id: personId,
        chat_id: from.chatId,
        hand,
        target: HubGrant.targetOf(hand, wish.target),
        mode,
        term: ShareRequest.termOf(hand, term),
        reason: wish.reason,
        status: from.status,
        created_at: new Date(),
      },
      true,
    );
  }

  static restore(row: ShareRequestRow): ShareRequest {
    return new ShareRequest(row);
  }

  private static termOf(hand: string, term: string): ShareRequestRow['term'] {
    if (!ValueList.has(SHARE_REQUEST_TERM, term))
      throw new RuleViolation(`모르는 기간이에요: ${term}`);
    if (hand === 'shell' && term === 'open')
      throw new RuleViolation('셸은 하루까지만 요청할 수 있어요').because('shell_term');
    return term;
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get hubId(): string {
    return this.row.hub_id;
  }

  get personId(): string | null {
    return this.row.person_id;
  }

  get hand(): string {
    return this.row.hand;
  }

  get isDraft(): boolean {
    return this.row.status === 'draft';
  }

  /** 알림에 쓰는 줄 */
  get line(): Readonly<ShareRequestRow> {
    return this.row;
  }

  /** 같은 사람 · 손 · 대상의 요청인가 */
  sameAs(other: ShareRequest): boolean {
    return (
      this.row.person_id === other.row.person_id &&
      this.row.hand === other.row.hand &&
      this.row.target === other.row.target
    );
  }

  /** 사람이 눌러 보낸다. 기간은 이때 바꿀 수 있다 */
  send(term: string | null): void {
    if (this.row.status !== 'draft') throw new Conflict('이미 보낸 요청이에요');
    if (term !== null) this.put('term', ShareRequest.termOf(this.row.hand, term));
    this.put('status', 'asked');
  }

  /** 이 허락이 요청한 것을 덮는가 */
  metBy(share: { covers(hand: string, target: string, mode: string): boolean }): boolean {
    return share.covers(this.row.hand, this.row.target, this.row.mode);
  }

  /** 주인의 답. 보내지 않은 요청 · 이미 답한 요청이면 409 */
  answer(status: 'allowed' | 'denied', now: Date): void {
    if (this.row.status !== 'asked') throw new Conflict('이미 답했거나 거둔 요청이에요');
    this.put('status', status);
    this.put('answered_at', now);
  }

  /** 주인이 요청과 같은 것을 스스로 허락했거나, 더는 쓸모가 없다 */
  settle(status: 'allowed' | 'closed', now: Date): void {
    this.put('status', status);
    this.put('answered_at', now);
  }
}
