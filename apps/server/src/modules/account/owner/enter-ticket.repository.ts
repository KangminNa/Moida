import { BaseRepository } from '../../platform';
import { enterTickets } from '../account.schema';
import type { EnterTicketRow } from '../account.tables';
import { EnterTicket } from './enter-ticket';

// account.enter_tickets ↔ EnterTicket (허브 앱의 콘솔 바로 들어가기, docs/허브.md 5f장).
// 열쇠가 해시라 TableRepository를 쓰지 않는다 (승인 코드와 같은 모양)
export class EnterTicketRepository extends BaseRepository<EnterTicket> {
  protected toEntity(row: EnterTicketRow): EnterTicket {
    return EnterTicket.restore(row);
  }

  /** 입장권을 잠그고 읽는다 (한 번만 쓰이게). 그 기기가 끊겼으면 없는 것과 같다 */
  async lock(ticketHash: string): Promise<EnterTicket | null> {
    const row = await this.row(enterTickets, { ticket_hash: ticketHash }, { lock: true });
    if (!row) return null;
    const [live] = await this.sql`
      SELECT 1 FROM account.devices WHERE id = ${row.device_id} AND revoked_at IS NULL`;
    return live ? EnterTicket.restore(row) : null;
  }

  /** 새 입장권은 넣고, 이미 있는 것은 쓴 때만 고친다 */
  async save(ticket: EnterTicket): Promise<void> {
    await this.sql`
      INSERT INTO account.enter_tickets ${this.sql(ticket.unsaved as never)}
      ON CONFLICT (ticket_hash) DO UPDATE SET used_at = EXCLUDED.used_at`;
  }

  /** 그 기기가 since 뒤에 받은 입장권 수 (1분 한도) */
  async countSince(deviceId: string, since: Date): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM account.enter_tickets
      WHERE device_id = ${deviceId} AND created_at > ${since}`;
    return row?.n ?? 0;
  }

  /** 하루 지난 그 기기의 입장권을 지운다 (해시뿐이라 남길 까닭이 없다) */
  async deleteOld(deviceId: string, before: Date): Promise<void> {
    await this.sql`
      DELETE FROM account.enter_tickets WHERE device_id = ${deviceId} AND expires_at < ${before}`;
  }

  /** 허브 기기를 승인한 관리자. 끊긴 기기면 undefined, 주인이 비어 있으면 null */
  async deviceUser(deviceId: string): Promise<string | null | undefined> {
    const [row] = await this.sql<{ user_id: string | null }[]>`
      SELECT user_id FROM account.devices WHERE id = ${deviceId} AND revoked_at IS NULL`;
    return row ? row.user_id : undefined;
  }
}
