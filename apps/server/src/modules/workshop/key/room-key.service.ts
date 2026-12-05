import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Forbidden,
  HostGate,
  MemberActor,
  NotFound,
  RoomKeyActor,
  RoomKeys,
} from '../../platform';
import { AccessToken } from '../grant/access-token.policy';
import { RoomQuery } from '../room/room.query';
import { RoomKey } from './room-key';
import type { RoomKeyInput } from './room-key.input';
import { RoomKeyRepository } from './room-key.repository';
import { RoomKeyMadeView, type RoomKeyView } from './room-key.view';

// 참여자의 AI 토큰 쓰기 (작업장 W3d, docs/작업장.md 14.4): 편집 권한 이상인 회원이 만들고 끊는다. 관리자도 끊는다.
// 토큰은 그 작업 하나에만 열리고, 쓸 때마다 참여 권한을 다시 본다 (RoomQuery.seat)
@Injectable()
export class RoomKeyService extends BaseService {
  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly gate: HostGate,
  ) {
    super(db);
  }

  /** 회원이 만든다 (편집 권한 이상, 회원 × 작업마다 3개). 같은 requestId는 처음 토큰 (원문 없이) */
  async create(actor: Actor, roomId: string, req: RoomKeyInput): Promise<RoomKeyMadeView> {
    if (actor instanceof RoomKeyActor) throw new Forbidden('member', '회원이 직접 만들어요');
    const seat = await this.rooms.seat(actor, roomId, true);
    const memberId = seat.member;
    if (memberId === null) throw new Forbidden('member', '참여자가 자기 AI를 붙여요');
    seat.assertMay('edit');
    const origin = await this.gate.siteOrigin();
    const mcpUrl = origin === null ? null : `${origin}/mcp`;
    return this.transaction(async (tx) => {
      const repo = new RoomKeyRepository(tx);
      const before = await repo.sent(memberId, req.requestId);
      if (before) return new RoomKeyMadeView(before.view(), null, mcpUrl);
      const now = new Date();
      const token = `${RoomKeys.PREFIX}${AccessToken.make().token}`;
      const key = RoomKey.open(
        { spaceId: seat.room.space_id, roomId: seat.room.id, memberId },
        req.label,
        AccessToken.hashOf(token),
        req.requestId,
        await repo.liveOf(seat.room.id, memberId, now),
        now,
      );
      await repo.save(key);
      return new RoomKeyMadeView(key.view(), token, mcpUrl);
    });
  }

  /** 끊기: 회원은 자기 토큰만(남의 것 404), 관리자는 공간의 토큰 모두 */
  async revoke(actor: Actor, id: string): Promise<RoomKeyView> {
    const owner = actor.kind === 'owner';
    const space = owner ? actor.requireSpace() : MemberActor.require(actor).memberSpaceId;
    if (actor instanceof RoomKeyActor) throw new Forbidden('member', '회원이 직접 끊어요');
    return this.transaction(async (tx) => {
      const repo = new RoomKeyRepository(tx);
      const key = await repo.lock(space, id);
      if (!owner && key.memberId !== actor.id) throw new NotFound('없는 AI 연결이에요');
      key.revoke(owner ? 'owner' : 'member', new Date());
      await repo.save(key);
      return key.view();
    });
  }
}
