import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Forbidden,
  MemberActor,
  MemberDirectory,
  NotFound,
  PluginChats,
  RuleViolation,
  type VersionInput,
} from '../../platform';
import { RoomQuery } from '../room/room.query';
import type { RequestDecideInput, RequestInput } from './request.input';
import { RequestRepository } from './request.repository';
import type { RoomRequestView } from './request.view';
import { RoomRequest } from './room-request';

// 요청 쓰기 (작업장 W3b, docs/작업장.md 14.2): 회원은 요청하고 · 거두고, 관리자는 승인 · 거절한다.
// 승인은 같은 트랜잭션에서 그 작업에 묶인 작업장 범위의 Moda 에이전트 대화를 연다 (platform PluginChats, task가 등록).
// 그 대화의 일은 작업장 도구와 맡기기 · 계획 도구만 쓰고 관리자의 보관함 · 나에 대한 기록을 보지 않는다 (6.1)
@Injectable()
export class RequestService extends BaseService {
  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly chats: PluginChats,
    private readonly directory: MemberDirectory,
  ) {
    super(db);
  }

  /** 회원이 요청한다 (요청 권한 이상). 같은 requestId는 처음 요청 */
  async create(actor: Actor, roomId: string, req: RequestInput): Promise<RoomRequestView> {
    const seat = await this.rooms.seat(actor, roomId, true);
    const memberId = seat.member;
    if (memberId === null) throw new Forbidden('member', '참여자만 요청해요');
    seat.assertMay('request');
    return this.transaction(async (tx) => {
      const repo = new RequestRepository(tx);
      const before = await repo.sent(memberId, req.requestId);
      if (before) return before.view(false);
      if (
        req.itemVersionId !== null &&
        (await repo.targetOf(seat.room.id, req.itemVersionId)) === null
      )
        throw new NotFound('없는 버전이에요');
      const spaceId = seat.room.space_id;
      const request = RoomRequest.open(
        { spaceId, roomId: seat.room.id, memberId, itemVersionId: req.itemVersionId },
        req.body,
        req.requestId,
        await repo.pendingOf(spaceId, memberId),
        new Date(),
      );
      await repo.save(request);
      return request.view(false);
    });
  }

  /** 회원이 자기 요청을 거둔다 (기다리는 것만). 남의 요청은 404 */
  async withdraw(actor: Actor, req: VersionInput): Promise<RoomRequestView> {
    const me = MemberActor.require(actor);
    return this.transaction(async (tx) => {
      const repo = new RequestRepository(tx);
      const request = await repo.lock(me.memberSpaceId, req.id);
      if (request.memberId !== me.id) throw new NotFound('없는 요청이에요');
      request.assertVersion(req.version);
      request.withdraw(new Date());
      await repo.save(request);
      return request.view(false);
    });
  }

  /** 관리자가 정한다. 승인하면 작업장 범위의 대화를 열고 그 id를 적는다 (보관한 작업이면 422) */
  async decide(actor: Actor, req: RequestDecideInput): Promise<RoomRequestView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new RequestRepository(tx);
      const request = await repo.lock(spaceId, req.id);
      request.assertVersion(req.version);
      request.decide(req.approve, req.note, new Date());
      if (req.approve) {
        const room = await repo.roomOf(request.roomId);
        if (!room) throw new NotFound('없는 작업이에요');
        if (room.state === 'archived')
          throw new RuleViolation('보관한 작업이에요').because('room_archived');
        const target =
          request.itemVersionId === null
            ? null
            : await repo.targetOf(request.roomId, request.itemVersionId);
        const text = request.chatText(room.name, target);
        const sent = await this.chats.send(
          tx,
          spaceId,
          null,
          request.chatRequestId,
          text,
          request.roomId,
        );
        request.opened(sent.chatId);
      }
      await repo.save(request);
      const profiles = await this.directory.profiles(tx, [request.memberId]);
      return request.view(true, profiles.get(request.memberId)?.email ?? null);
    });
  }
}
