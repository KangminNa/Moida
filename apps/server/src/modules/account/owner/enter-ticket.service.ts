import { Injectable } from '@nestjs/common';
import { Actor, BaseService, Forbidden, type Sql, TooManyRequests } from '../../platform';
import { EnterTicket } from './enter-ticket';
import { EnterTicketRepository } from './enter-ticket.repository';
import { EnterTicketView } from './enter-ticket.view';
import { WebSession } from './owner';
import { OwnerRepository } from './owner.repository';

// 허브 앱의 콘솔 바로 들어가기 (2026-12-18, docs/허브.md 5f장).
// 허브 기기(기기 토큰)가 60초짜리 1회용 입장권을 받고, 앱 창이 그 입장권으로 GET api/auth/enter를 열면
// 그 기기를 승인한 관리자의 보통 로그인(30일, 방법 hub)이 생긴다. 그 기기를 끊으면 이 로그인도 끝난다 (2026-12-25). 입장권은 한 번 · 60초 · 기기마다 1분에 6장.
@Injectable()
export class EnterTicketService extends BaseService {
  /** 허브 기기만. 끊긴 기기 · 주인 없는 서버면 403 */
  async issue(actor: Actor): Promise<EnterTicketView> {
    if (actor.kind !== 'device' || !actor.can(Actor.HUB) || !actor.id)
      throw new Forbidden(Actor.HUB, '허브 앱만 받을 수 있어요');
    const deviceId = actor.id;
    return this.transaction(async (tx) => {
      const tickets = new EnterTicketRepository(tx);
      const now = new Date();
      const userId = await this.ownerOf(tx, tickets, deviceId);
      if (
        (await tickets.countSince(deviceId, new Date(now.getTime() - 60_000))) >=
        EnterTicket.PER_MINUTE
      )
        throw new TooManyRequests('잠시 뒤에 다시 열어 주세요');
      await tickets.deleteOld(deviceId, new Date(now.getTime() - 86_400_000));
      const ticket = EnterTicket.issue(deviceId, userId, now);
      await tickets.save(ticket);
      return ticket.view();
    });
  }

  /**
   * 입장권을 한 번 쓰고 새 로그인을 만든다. 맞지 않거나 끝났으면 401.
   * 이미 로그인한 창이면 입장권만 쓰고 새 로그인은 만들지 않는다 (null): 앱을 열 때마다 로그인이 쌓이지 않게
   */
  async enter(
    actor: Actor,
    ticket: string,
    ip: string,
    userAgent: string,
  ): Promise<WebSession | null> {
    return this.transaction(async (tx) => {
      const tickets = new EnterTicketRepository(tx);
      const owners = new OwnerRepository(tx);
      const found = await tickets.lock(EnterTicket.hash(ticket));
      if (!found) throw EnterTicket.wrong();
      const now = new Date();
      found.use(now);
      await tickets.save(found);
      if (actor.kind === 'owner' || actor.kind === 'member') return null;
      const owner = await owners.findById(found.userId);
      if (!owner) throw EnterTicket.wrong();
      const since = new Date(now.getTime() - WebSession.KNOWN_DAYS * 86_400_000);
      const session = owner.startSession(
        ip,
        userAgent,
        now,
        'hub',
        await owners.recentIps(owner.id, since),
        found.deviceId,
      );
      await owners.save(owner);
      return session;
    });
  }

  /** 그 허브 기기를 승인한 관리자 (비었으면 공간의 관리자) */
  private async ownerOf(
    tx: Sql,
    tickets: EnterTicketRepository,
    deviceId: string,
  ): Promise<string> {
    const userId = await tickets.deviceUser(deviceId);
    if (userId === undefined) throw new Forbidden(Actor.HUB, '끊긴 허브예요');
    if (userId) return userId;
    const owner = await new OwnerRepository(tx).findOnly();
    if (!owner) throw new Forbidden(Actor.HUB, '관리자 계정부터 만들어 주세요');
    return owner.id;
  }
}
