import { BaseEntity, Conflict, DomainEvent, RuleViolation, TableEntity } from '../../platform';
import type { RoomRequestNew, RoomRequestRow } from '../workshop.tables';
import { RoomRequestView } from './request.view';

// 회원의 요청 하나 (작업장 W3b, docs/작업장.md 14.2): 요청 권한(request) 이상인 회원이 작업에 남기고 관리자가 정한다.
//   pending → approved(그 작업에 묶인 작업장 범위의 Moda 에이전트 대화가 열린다, chat_id) · rejected · withdrawn(회원이 거둠)
// 한 번만 정하고, 본문은 바꾸지 않으며 지우지 않는다 (원칙 2, DB 트리거도)
export class RoomRequest extends TableEntity<RoomRequestRow, RoomRequestNew> {
  static readonly CHANGED = 'workshop.request.changed';
  static readonly BODY_MAX = 2000;
  static readonly NOTE_MAX = 1000;
  /** 회원 한 사람이 한 공간에 동시에 기다리게 둘 수 있는 요청 */
  static readonly PENDING_MAX = 20;
  /** 대화 요청 id의 앞머리 (task는 UUID 모양을 콘솔의 말로 본다) */
  private static readonly CHAT_PREFIX = 'room-request:';

  static open(
    fields: { spaceId: string; roomId: string; memberId: string; itemVersionId: string | null },
    body: string,
    requestId: string,
    pending: number,
    now: Date,
  ): RoomRequest {
    const text = body.trim();
    if (text.length < 1 || text.length > RoomRequest.BODY_MAX)
      throw new RuleViolation(`요청은 1~${RoomRequest.BODY_MAX}자예요`).because('request_body');
    if (pending >= RoomRequest.PENDING_MAX)
      throw new RuleViolation(
        `기다리는 요청이 ${RoomRequest.PENDING_MAX}개예요. 정해진 뒤에 더 보내요`,
      ).because('request_pending_max');
    const request = new RoomRequest(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        room_id: fields.roomId,
        member_id: fields.memberId,
        item_version_id: fields.itemVersionId,
        body: text,
        request_id: requestId,
        created_at: now,
      },
      true,
    );
    request.changed();
    return request;
  }

  static restore(row: RoomRequestRow): RoomRequest {
    return new RoomRequest(row);
  }

  get roomId(): string {
    return this.row.room_id;
  }

  get memberId(): string {
    return this.row.member_id;
  }

  get itemVersionId(): string | null {
    return this.row.item_version_id;
  }

  /** 대화에 보낼 요청 id: 같은 요청을 두 번 승인해도 대화는 하나 */
  get chatRequestId(): string {
    return `${RoomRequest.CHAT_PREFIX}${this.id}`;
  }

  /** 관리자가 정한다. approve면 열린 대화를 함께 적는다 (chatId) */
  decide(approve: boolean, note: string | null, now: Date): void {
    this.assertPending();
    this.put('state', approve ? 'approved' : 'rejected');
    this.put('note', RoomRequest.note(note));
    this.put('decided_at', now);
    this.changed();
  }

  /** 승인으로 열린 대화 */
  opened(chatId: string): void {
    if (this.row.state !== 'approved') throw new Conflict('승인한 요청만 대화를 열어요');
    this.put('chat_id', chatId);
  }

  /** 회원이 거둔다 (기다리는 것만) */
  withdraw(now: Date): void {
    this.assertPending();
    this.put('state', 'withdrawn');
    this.put('decided_at', now);
    this.changed();
  }

  /**
   * 대화의 첫 메시지: 작업 이름 · 요청 · 대상 판 · 관리자 메모. 회원의 주소는 싣지 않는다 (AI에 회원 주소를 옮기지 않는다).
   * 승인한 관리자의 말로 들어가고, 요청 본문은 인용으로 둔다
   */
  chatText(roomName: string, target: string | null): string {
    const quoted = this.row.body
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    const parts = [`작업장 요청 · ${roomName}`, '참여자의 요청:', quoted];
    if (target !== null) parts.push(`대상: ${target}`);
    if (this.row.note !== null) parts.push(`관리자 메모: ${this.row.note}`);
    return parts.join('\n\n');
  }

  /** 회원의 화면이면 owner false (주소 · 대화 없이) */
  view(owner: boolean, email: string | null = null): RoomRequestView {
    return new RoomRequestView(this.row, owner, email);
  }

  private assertPending(): void {
    if (this.row.state !== 'pending')
      throw new Conflict('이미 정한 요청이에요').because('request_decided');
  }

  private changed(): void {
    this.record(
      new DomainEvent(RoomRequest.CHANGED, 1, this.row.space_id, {
        requestId: this.id,
        roomId: this.row.room_id,
        memberId: this.row.member_id,
        state: this.row.state ?? 'pending',
      }),
    );
  }

  private static note(note: string | null): string | null {
    const text = note?.trim() ?? '';
    if (text.length > RoomRequest.NOTE_MAX)
      throw new RuleViolation(`메모는 ${RoomRequest.NOTE_MAX}자까지예요`).because('request_note');
    return text === '' ? null : text;
  }
}
