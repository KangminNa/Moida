import { createHash, randomBytes } from 'node:crypto';
import { BaseEntity, Unauthenticated } from '../../platform';
import type { EnterTicketNew, EnterTicketRow } from '../account.tables';
import { EnterTicketView } from './enter-ticket.view';

// 허브 앱의 콘솔 바로 들어가기 (2026-12-18, docs/허브.md 5f장): 허브 기기가 받는 60초짜리 1회용 입장권.
// 앱 창이 GET api/auth/enter?ticket=…을 열면 서버가 한 번 쓰고 그 기기를 승인한 관리자의 보통 로그인을 만든다.
// 원문은 만든 순간에만 있고(앱에 한 번), DB에는 해시만 둔다. 열쇠가 해시라 TableEntity가 아니라 BaseEntity다
export class EnterTicket extends BaseEntity {
  static readonly TTL_MS = 60_000;
  /** 한 기기가 1분 안에 받을 수 있는 입장권 수 (앱 창을 여는 사람 손보다 넉넉하게) */
  static readonly PER_MINUTE = 6;
  private static readonly WRONG = '맞지 않거나 끝난 입장권이에요. 앱에서 콘솔을 다시 열어 주세요';

  private constructor(
    private row: EnterTicketNew,
    /** 만든 순간에만 있는 원문 */
    readonly ticket: string | null,
  ) {
    super(row.ticket_hash, 1);
  }

  static issue(deviceId: string, userId: string, now: Date): EnterTicket {
    const ticket = randomBytes(32).toString('base64url');
    return new EnterTicket(
      {
        ticket_hash: EnterTicket.hash(ticket),
        device_id: deviceId,
        user_id: userId,
        created_at: now,
        expires_at: new Date(now.getTime() + EnterTicket.TTL_MS),
        used_at: null,
      },
      ticket,
    );
  }

  static restore(row: EnterTicketRow): EnterTicket {
    return new EnterTicket(row, null);
  }

  static hash(ticket: string): string {
    return createHash('sha256').update(ticket).digest('hex');
  }

  /** 저장할 행. Repository가 부른다 */
  get unsaved(): Readonly<EnterTicketNew> {
    return this.row;
  }

  get deviceId(): string {
    return this.row.device_id;
  }

  get userId(): string {
    return this.row.user_id;
  }

  /** 만든 순간의 응답 (원문은 이때 한 번) */
  view(): EnterTicketView {
    return new EnterTicketView(this.ticket ?? '', this.row.expires_at);
  }

  /** 한 번 쓴다. 이미 썼거나 끝났으면 401 (어느 쪽인지는 알리지 않는다) */
  use(now: Date): void {
    if (this.row.used_at || now.getTime() >= this.row.expires_at.getTime())
      throw new Unauthenticated(EnterTicket.WRONG);
    this.row = { ...this.row, used_at: now };
  }

  /** 없는 입장권과 같은 말 */
  static wrong(): Unauthenticated {
    return new Unauthenticated(EnterTicket.WRONG);
  }
}
