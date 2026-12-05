import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseService,
  Database,
  Idempotency,
  NotFound,
  RuleViolation,
  type VersionInput,
} from '../../platform';
import { RoomQuery } from '../room/room.query';
import type { RoomSeat } from '../room/room-seat.policy';
import type { BriefAddInput, BriefSettleInput, BriefWorkInput } from './brief.input';
import { BriefRepository } from './brief.repository';
import { type BriefLineView, BriefWorkView } from './brief.view';
import { BriefLine } from './brief-line';

// 작업 기억 쓰기 (작업장 W3a, docs/작업장.md 14.1): 관리자는 쓰고 · 끝내고 · 끝낼 것 제안을 정한다 (회원은 보기만).
// 에이전트(MCP room_brief)는 그 일의 작업에 줄을 더하고, 자기 줄은 끝내고, 관리자 줄은 끝낼 것을 제안한다 (원칙 3)
@Injectable()
export class BriefService extends BaseService {
  private static readonly ADD = 'room_brief_add';
  private static readonly WORK = 'room_brief_work';

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
  ) {
    super(db);
  }

  /** 관리자가 한 줄 쓴다. 같은 requestId는 처음 줄 */
  async add(actor: Actor, roomId: string, req: BriefAddInput): Promise<BriefLineView> {
    actor.assertOwner();
    const seat = await this.rooms.seat(actor, roomId, true);
    return this.transaction(async (tx) => {
      const repo = new BriefRepository(tx);
      const once = new Idempotency(tx, seat.room.space_id, req.requestId, BriefService.ADD);
      const before = await once.previous();
      if (before) return (await repo.load(seat.room.space_id, String(before.lineId))).view();
      const line = BriefLine.open(
        { spaceId: seat.room.space_id, roomId: seat.room.id, section: req.section, taskId: null },
        req.body,
        ['owner', actor.id],
        await repo.liveLength(seat.room.id),
        new Date(),
      );
      await repo.save(line);
      await once.remember({ lineId: line.id });
      return line.view();
    });
  }

  /** 관리자가 끝낸다 (에이전트가 쓴 줄도). 본 version이 지금과 다르면 409 */
  end(actor: Actor, req: VersionInput): Promise<BriefLineView> {
    return this.ownerChange(actor, req.id, req.version, (line) => line.end('owner', new Date()));
  }

  /** 관리자가 끝낼 것 제안을 정한다: 받아들이면 끝내고 버리면 제안만 지운다 */
  settle(actor: Actor, req: BriefSettleInput): Promise<BriefLineView> {
    return this.ownerChange(actor, req.id, req.version, (line) =>
      line.settle(req.accept, new Date()),
    );
  }

  /** 에이전트 (MCP room_brief): 그 일의 작업에. 같은 request_id는 처음 결과 */
  async work(actor: Actor, req: BriefWorkInput): Promise<BriefWorkView> {
    actor.assertCan(Actor.AGENT);
    const seat = await this.rooms.seat(actor, await this.rooms.workRoom(actor), true);
    const spaceId = seat.room.space_id;
    return this.transaction(async (tx) => {
      const once = new Idempotency(tx, spaceId, req.requestId, BriefService.WORK);
      const before = await once.previous();
      if (before)
        return new BriefWorkView(
          BriefService.ids(before.added),
          BriefService.ids(before.ended),
          BriefService.ids(before.proposed),
        );
      const repo = new BriefRepository(tx);
      const now = new Date();
      const ended: string[] = [];
      const proposed: string[] = [];
      for (const e of req.end) {
        const line = await this.inRoom(repo, seat, e.id);
        if (line.byOwner) {
          if (e.reason === null)
            throw new RuleViolation('관리자가 쓴 줄은 끝낼 까닭(reason)을 적어 제안해요').because(
              'brief_reason',
            );
          line.propose(e.reason, actor.id);
          proposed.push(line.id);
        } else {
          line.end('agent', now);
          ended.push(line.id);
        }
        await repo.save(line);
      }
      const added: string[] = [];
      for (const a of req.add) {
        const line = BriefLine.open(
          { spaceId, roomId: seat.room.id, section: a.section, taskId: actor.runTask() },
          a.body,
          ['agent', actor.id],
          await repo.liveLength(seat.room.id),
          now,
        );
        await repo.save(line);
        added.push(line.id);
      }
      await once.remember({ added, ended, proposed });
      return new BriefWorkView(added, ended, proposed);
    });
  }

  private async ownerChange(
    actor: Actor,
    id: string,
    version: number,
    change: (line: BriefLine) => void,
  ): Promise<BriefLineView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new BriefRepository(tx);
      const line = await repo.lock(spaceId, id);
      line.assertVersion(version);
      change(line);
      await repo.save(line);
      return line.view();
    });
  }

  /** 그 작업의 줄 (다른 작업의 줄은 있는지도 알리지 않는다) */
  private async inRoom(repo: BriefRepository, seat: RoomSeat, id: string): Promise<BriefLine> {
    const line = await repo.lock(seat.room.space_id, id).catch(() => null);
    if (!line || line.roomId !== seat.room.id) throw new NotFound('이 작업의 기억 줄이 아니에요');
    return line;
  }

  private static ids(value: unknown): string[] {
    return Array.isArray(value) ? value.map(String) : [];
  }
}
