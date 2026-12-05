import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Conflict,
  Database,
  Forbidden,
  NotFound,
  Publishers,
  RuleViolation,
  type Sql,
  type VersionInput,
} from '../../platform';
import { RoomQuery } from '../room/room.query';
import { RoomSeat } from '../room/room-seat.policy';
import { Publish } from './publish';
import type { PublishDecideInput, PublishInput } from './publish.input';
import { PublishRepository } from './publish.repository';
import type { PublishView } from './publish.view';
import { PublishDraft } from './publish-draft.policy';

// 발행 계획 쓰기 (작업장 W4c, docs/작업장.md 15.3). 관리자 · 편집 권한 이상의 회원 · 에이전트 · 회원의 AI가 올리고,
// 관리자만 정한다 (원칙 7: 늘 승인, 자동 보내기 없음). 승인하면 같은 트랜잭션에서 platform Publishers의 대상(letter: search의
// 구독 메일)이 회차 하나로 받는다: 받는 사람이 없거나 메일을 보낼 수 없으면 승인도 되지 않는다 (422). 보내기는 대상의 반복 작업이 한다
@Injectable()
export class PublishService extends BaseService {
  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly publishers: Publishers,
  ) {
    super(db);
  }

  /** 사람이 올린다 (POST api/rooms/:id/publishes) */
  async create(actor: Actor, roomId: string, req: PublishInput): Promise<PublishView> {
    const seat = await this.rooms.seat(actor, roomId, true);
    return this.open(seat, req);
  }

  /** MCP room_publish (에이전트 · 회원의 AI): 그 일 · 토큰의 작업에 */
  async put(actor: Actor, req: PublishInput): Promise<PublishView> {
    const seat = await this.rooms.seat(actor, await this.rooms.workRoom(actor), true);
    return this.open(seat, req);
  }

  /** 올린 사람이나 관리자가 거둔다 (기다리는 것만). 다른 사람의 계획 · 다른 작업은 404 */
  async withdraw(actor: Actor, req: VersionInput): Promise<PublishView> {
    return this.transaction(async (tx) => {
      const repo = new PublishRepository(tx);
      const publish = await repo.lock(RoomSeat.spaceOf(actor), req.id);
      const seat = await this.rooms.seat(actor, publish.roomId, false);
      publish.assertVersion(req.version);
      if (!publish.withdraw(seat.by, seat.by[0] === 'owner', new Date()))
        throw new NotFound('없는 발행 계획이에요');
      await repo.save(publish);
      return publish.view(seat.by[0] === 'owner');
    });
  }

  /** 관리자가 정한다. 승인하면 대상이 받고 그 회차 · 받는 사람 수를 적는다 */
  async decide(actor: Actor, req: PublishDecideInput): Promise<PublishView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new PublishRepository(tx);
      const publish = await repo.lock(spaceId, req.id);
      await repo.lockVersion(publish.itemVersionId);
      publish.assertVersion(req.version);
      const now = new Date();
      if (!req.approve) publish.reject(req.note, now);
      else await this.approve(tx, repo, publish, req, spaceId, now);
      await repo.save(publish);
      return publish.view(true);
    });
  }

  private async approve(
    tx: Sql,
    repo: PublishRepository,
    publish: Publish,
    req: PublishDecideInput,
    spaceId: string,
    now: Date,
  ): Promise<void> {
    const place = req.place ?? publish.place;
    if (place === null) throw new RuleViolation('보낼 구독 흐름을 골라야 해요').because('no_place');
    const label = await this.labelOf(tx, publish.target, spaceId, place);
    if (await repo.wasSent(publish.itemVersionId, publish.target, place))
      throw new Conflict('이 버전은 이미 그 흐름에 보냈어요').because('already_sent');
    const source = await repo.source(publish.roomId, publish.itemVersionId);
    if (!source) throw new NotFound('없는 버전이에요');
    PublishDraft.assertPublishable(source);
    const pages = source.kind === 'card' ? await repo.pages(source.id) : [];
    const got = await this.publishers.queue(
      tx,
      publish.target,
      {
        spaceId,
        publishId: publish.id,
        place,
        subject: publish.subject,
        markdown: PublishDraft.markdown(source, publish.intro),
        images: pages.map((p) => ({ hash: p.blob_hash, width: p.width, height: p.height })),
      },
      now,
    );
    publish.approve(place, label, got.ref, got.readers, req.note, now);
  }

  private async open(seat: RoomSeat, req: PublishInput): Promise<PublishView> {
    seat.assertMay('edit');
    const owner = seat.by[0] === 'owner';
    if (req.place !== null && !owner) throw new Forbidden('owner', '보낼 곳은 관리자가 골라요');
    const spaceId = seat.room.space_id;
    return this.transaction(async (tx) => {
      const repo = new PublishRepository(tx);
      if (req.requestId !== null) {
        const before = await repo.sent(spaceId, req.requestId);
        if (before) return before.view(owner);
      }
      const versionId =
        req.itemVersionId ?? (await repo.versionOf(seat.room.id, req.itemId ?? '', req.versionN));
      const source = versionId === null ? null : await repo.source(seat.room.id, versionId);
      if (!source) throw new NotFound('없는 버전이에요');
      PublishDraft.assertPublishable(source);
      await repo.lockVersion(source.id);
      if (await repo.hasOpen(source.id, Publish.TARGET))
        throw new Conflict('이 버전의 발행 계획이 이미 승인을 기다려요').because('publish_open');
      const publish = Publish.open(
        { spaceId, roomId: seat.room.id, itemId: source.item_id, itemVersionId: source.id },
        seat.by,
        seat.engine,
        req.subject,
        req.intro,
        req.requestId ?? Publish.newId(),
        new Date(),
      );
      if (req.place !== null)
        publish.aim(req.place, await this.labelOf(tx, Publish.TARGET, spaceId, req.place));
      await repo.save(publish);
      return publish.view(owner);
    });
  }

  /** 보낼 수 있는 곳의 이름. 지금 없는 곳이면 422 no_place */
  private async labelOf(tx: Sql, target: string, spaceId: string, place: string): Promise<string> {
    const found = (await this.publishers.places(tx, target, spaceId)).find((p) => p.ref === place);
    if (!found) throw new RuleViolation('지금 보낼 수 있는 흐름이 아니에요').because('no_place');
    return found.label;
  }
}
