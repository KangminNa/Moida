import { Injectable } from '@nestjs/common';
import {
  Actor,
  ChatTargets,
  Conflict,
  Database,
  EntityService,
  Forbidden,
  RuleViolation,
  type Sql,
  TeamPeople,
} from '../../platform';
import { Hub } from '../computer/hub';
import { HubQuery } from '../computer/hub.query';
import { HubRepository } from '../computer/hub.repository';
import type { HubView } from '../computer/hub.view';
import { HubGrantRepository } from '../grant/hub-grant.repository';
import { HubNotices } from '../hub-notices';
import { HubLinks } from '../link/hub-links';
import { HubRelay } from '../link/hub-relay';
import { HubShare, type ShareTerms } from './hub-share';
import type { ShareIdInput, ShareInput } from './hub-share.input';
import { HubShareRepository } from './hub-share.repository';
import { ShareRequest } from './share-request';
import type { ShareAllowInput, ShareAskInput, ShareSendInput } from './share-request.input';
import { ShareRequestQuery } from './share-request.query';
import { ShareRequestRepository } from './share-request.repository';
import type { ShareRequestView } from './share-request.view';

// 허락과 그 요청 쓰기 (O5b 2026-12-23, docs/팀.md 7장, 원칙 7: 권한은 사람). 허락 · 거절은 그 컴퓨터의 주인(웹)만이고 관리자도
// 남의 컴퓨터는 허락하지 못한다. 거두기는 주인의 웹과 그 컴퓨터의 앱에서. 바뀌면 연결된 앱에 바로 알리고, 앱은 허락이 끝난
// 사람의 도는 스크립트를 멈춘다. Moda는 필요하다고 알리기만 하고(draft) 보내는 것은 사람이다
@Injectable()
export class HubShareService extends EntityService<HubShare> {
  constructor(
    db: Database,
    private readonly hubs: HubQuery,
    private readonly requests: ShareRequestQuery,
    private readonly people: TeamPeople,
    private readonly chats: ChatTargets,
    private readonly links: HubLinks,
    private readonly relay: HubRelay,
  ) {
    super(db);
  }

  protected store(tx: Sql): HubShareRepository {
    return new HubShareRepository(tx);
  }

  /** 허락한다. 같은 사람 · 손 · 대상에 다시 주면 앞의 것을 거두고 새로 (기한 늘리기 · 읽기 → 쓰기) */
  async share(actor: Actor, req: ShareInput): Promise<HubView> {
    actor.assertPerson();
    const team = await this.people.of(actor);
    await this.transaction(async (tx) => {
      const { ownerId } = await new HubRepository(tx).lock(actor.requireSpace(), req.hubId);
      actor.assertOwns(ownerId);
      if (req.personId === ownerId || !team.present(req.personId))
        throw new RuleViolation('팀에 있는 다른 사람을 골라 주세요').because('person_unknown');
      await this.give(tx, actor.requireSpace(), req.hubId, req.personId, req.terms);
    });
    return this.pushState(actor, req.hubId);
  }

  /** 요청에 허락한다. 대상 · 권한 · 기한은 주인이 줄일 수 있다 */
  async allow(actor: Actor, req: ShareAllowInput): Promise<HubView> {
    const request = await this.answer(actor, req.requestId, 'allowed', (tx, r) =>
      this.give(tx, r.spaceId, r.hubId, r.personId, {
        hand: r.hand,
        target: req.target,
        mode: req.mode,
        until: req.until,
      }),
    );
    return this.pushState(actor, request.hubId);
  }

  async deny(actor: Actor, requestId: string): Promise<HubView> {
    const request = await this.answer(actor, requestId, 'denied');
    return this.pushState(actor, request.hubId);
  }

  async revoke(actor: Actor, req: ShareIdInput): Promise<HubView> {
    actor.assertPerson();
    const hubId = await this.transaction(async (tx) => {
      const shares = this.store(tx);
      const share = await shares.lock(actor.requireSpace(), req.shareId);
      actor.assertOwns((await new HubRepository(tx).load(share.spaceId, share.hubId)).ownerId);
      share.revoke(new Date());
      await shares.save(share);
      return share.hubId;
    });
    return this.pushState(actor, hubId);
  }

  /** 그 컴퓨터의 사람이 거뒀다 (앱의 share.off). 그 컴퓨터의 허락만 */
  async localOff(actor: Actor, hubId: string, req: ShareIdInput): Promise<void> {
    Hub.deviceOf(actor);
    await this.transaction(async (tx) => {
      const shares = this.store(tx);
      const share = await shares.lock(actor.requireSpace(), req.shareId);
      if (share.hubId !== hubId) throw new Forbidden(Actor.HUB, '이 컴퓨터의 허락이 아니에요');
      share.revoke(new Date());
      await shares.save(share);
    });
    await this.pushState(actor, hubId);
  }

  /** 웹에서 바로 요청한다. 같은 것을 이미 요청했으면 409, Moda가 알리기만 한 것이 있으면 그것을 대신한다 */
  async ask(actor: Actor, req: ShareAskInput): Promise<ShareRequestView> {
    actor.assertPerson();
    const request = await this.wish(actor, req, null);
    if (request.fresh) await this.tellHub(actor, request.hubId);
    else throw new Conflict('이미 요청했어요. 답을 기다리고 있어요').because('already_asked');
    return this.requests.one(actor, request.id);
  }

  /** Moda가 필요하다고 알린다 (hub_share_ask): 대화에 카드가 뜬다. 같은 것이 이미 있으면 그것을 돌려준다 */
  async draft(actor: Actor, req: ShareAskInput): Promise<ShareRequestView> {
    const chat = await this.chats.of(actor);
    if (chat === null) throw new RuleViolation('대화의 일에서만 알려요').because('no_chat');
    const request = await this.wish(actor, req, chat.chatId);
    return this.requests.one(actor, request.id);
  }

  /** 알린 것을 사람이 보낸다 */
  async send(actor: Actor, req: ShareSendInput): Promise<ShareRequestView> {
    actor.assertPerson();
    const person = await this.nameOf(actor);
    const hubId = await this.transaction(async (tx) => {
      const requests = new ShareRequestRepository(tx);
      const request = await requests.lock(actor.requireSpace(), req.requestId);
      actor.assertOwns(request.personId);
      request.send(req.term);
      await requests.save(request);
      const hub = await new HubRepository(tx).load(request.spaceId, request.hubId);
      await HubNotices.asked(tx, { ownerId: hub.ownerId, name: hub.name, person }, request.line);
      return request.hubId;
    });
    await this.tellHub(actor, hubId);
    return this.requests.one(actor, req.requestId);
  }

  /** 내보낸 사람의 허락 · 요청을 모두 거둔다 (이벤트, worker). 앱의 연결은 api 프로세스에 있어 HubRelay로 알린다 */
  async revokeOf(spaceId: string, personId: string): Promise<void> {
    const hubIds = await this.transaction(async (tx) => {
      const shares = this.store(tx);
      const requests = new ShareRequestRepository(tx);
      const now = new Date();
      const live = await shares.liveOf(spaceId, personId);
      for (const share of live) {
        share.revoke(now);
        await shares.save(share);
      }
      const open = await requests.openBy(spaceId, personId);
      for (const request of open) {
        request.settle('closed', now);
        await requests.save(request);
        await HubNotices.answered(tx, request.line);
      }
      return new Set([...live, ...open].map((s) => s.hubId));
    });
    for (const hubId of hubIds) await this.relay.call(spaceId, hubId);
  }

  /** 허락 하나를 남긴다: Moda에게 준 권한 안에서만. 그 허락이 덮는 기다리는 요청도 함께 끝난다 */
  private async give(
    tx: Sql,
    spaceId: string,
    hubId: string,
    personId: string | null,
    terms: ShareTerms,
  ): Promise<void> {
    const now = new Date();
    const share = HubShare.open(spaceId, hubId, personId, terms, now);
    share.assertWithin(await new HubGrantRepository(tx).liveOf(hubId));
    const shares = this.store(tx);
    for (const before of await shares.liveLike(share)) {
      before.revoke(now);
      await shares.save(before);
    }
    await shares.save(share);
    const requests = new ShareRequestRepository(tx);
    for (const request of await requests.openOf(hubId, personId)) {
      if (!request.metBy(share)) continue;
      request.settle('allowed', now);
      await requests.save(request);
      await HubNotices.answered(tx, request.line);
    }
  }

  /** 주인의 답 하나. 답이 끝나면 알림을 읽음으로 */
  private async answer(
    actor: Actor,
    requestId: string,
    status: 'allowed' | 'denied',
    then: (tx: Sql, request: ShareRequest) => Promise<void> = async () => {},
  ): Promise<ShareRequest> {
    actor.assertPerson();
    return this.transaction(async (tx) => {
      const requests = new ShareRequestRepository(tx);
      const request = await requests.lock(actor.requireSpace(), requestId);
      actor.assertOwns((await new HubRepository(tx).load(request.spaceId, request.hubId)).ownerId);
      request.answer(status, new Date());
      await requests.save(request);
      await HubNotices.answered(tx, request.line);
      await then(tx, request);
      return request;
    });
  }

  /** 요청 하나를 연다. chatId가 있으면 Moda가 알리는 것(draft)이고 같은 것이 있으면 그것을, 없으면 사람이 보내는 것(asked) */
  private async wish(
    actor: Actor,
    req: ShareAskInput,
    chatId: string | null,
  ): Promise<{ id: string; hubId: string; fresh: boolean }> {
    const spaceId = actor.requireSpace();
    const person = await this.nameOf(actor);
    return this.transaction(async (tx) => {
      const hub = await new HubRepository(tx).lock(spaceId, req.hubId);
      if (hub.ownerId === actor.ownerId)
        throw new RuleViolation('내 컴퓨터예요. 권한은 웹의 컴퓨터 화면에서 줘요').because(
          'own_hub',
        );
      const requests = new ShareRequestRepository(tx);
      const status = chatId === null ? 'asked' : 'draft';
      const next = ShareRequest.open(spaceId, req.hubId, actor.ownerId, req.wish, {
        status,
        chatId,
      });
      const same = (await requests.openOf(req.hubId, actor.ownerId)).find((r) => r.sameAs(next));
      if (same && (chatId !== null || !same.isDraft))
        return { id: same.id, hubId: req.hubId, fresh: false };
      if (same) {
        same.settle('closed', new Date());
        await requests.save(same);
      }
      await requests.save(next);
      if (status === 'asked')
        await HubNotices.asked(tx, { ownerId: hub.ownerId, name: hub.name, person }, next.line);
      return { id: next.id, hubId: req.hubId, fresh: true };
    });
  }

  private async nameOf(actor: Actor): Promise<string> {
    const label = (await this.people.of(actor)).nameOf(actor.ownerId);
    return label?.replace(/\(나\)$/, '') ?? '다른 사람';
  }

  /** 요청이 왔다: 그 컴퓨터의 앱에도 (주인이 웹을 보고 있지 않아도 안다). 요청한 사람은 그 컴퓨터를 볼 수 있다 */
  private async tellHub(actor: Actor, hubId: string): Promise<void> {
    await this.relay.call(actor.requireSpace(), hubId);
  }

  private async pushState(actor: Actor, hubId: string): Promise<HubView> {
    const view = await this.hubs.one(actor, hubId);
    this.links.sendState(hubId, view);
    return view;
  }
}
