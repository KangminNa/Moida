import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  CodeMail,
  Conflict,
  Database,
  HostGate,
  Idempotency,
} from '../../platform';
import { ProjectQuery } from '../../task';
import { RoomQuery } from '../room/room.query';
import { type GrantLineView, InviteSentView, type JoinLinkOpenedView } from '../room/room.view';
import { Grant } from './grant';
import type {
  GrantChangeInput,
  GrantDecideInput,
  InviteInput,
  JoinLinkInput,
  LinkIdInput,
} from './grant.input';
import { GrantRepository } from './grant.repository';
import type { GrantTarget } from './grant-target';
import { Invite } from './invite';
import { InviteRepository } from './invite.repository';
import { JoinLink } from './join-link';
import { JoinLinkRepository } from './join-link.repository';

// 참여 쓰기 · 주인 (docs/작업장.md 12.3 · 12.4): 초대 보내기, 권한 바꾸기 · 빼기, 청한 참여 정하기, 참여 링크 열기 · 끄기.
// 주인이 보낸 초대가 승인이다 (회원이 받으면 바로 active). 링크로 청한 참여는 여기의 decide가 승인이다.
// 초대 링크는 응답에 한 번 싣고, 메일 플러그인이 있으면 메일로도 보낸다 (기다리지 않는다). 대상은 같은 공간의 것만
@Injectable()
export class GrantService extends BaseService {
  private static readonly INVITE = 'workshop_invite';

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly projects: ProjectQuery,
    private readonly gate: HostGate,
    private readonly mail: CodeMail,
  ) {
    super(db);
  }

  async invite(actor: Actor, req: InviteInput): Promise<InviteSentView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const target = req.target;
    await this.assertTarget(actor, target);
    const origin = await this.gate.siteOrigin();
    const made = await this.transaction(async (tx) => {
      const once = new Idempotency(tx, spaceId, req.requestId, GrantService.INVITE);
      if (await once.previous())
        throw new Conflict('이미 보낸 초대예요. 참여 목록에서 보세요').because('already_invited');
      const grants = new GrantRepository(tx);
      await grants.lockTarget(target);
      const now = new Date();
      if (await grants.invitedEmail(target, req.email, now))
        throw new Conflict('이 주소로 보낸 초대가 있어요').because('already_invited');
      const grant = Grant.invite(spaceId, target, req.role, now);
      const invite = Invite.open(spaceId, grant.id, req.email, now);
      await grants.save(grant);
      await new InviteRepository(tx).save(invite);
      await once.remember({ grantId: grant.id });
      return { line: grant.view(req.email), token: invite.token ?? '' };
    });
    const link = GrantService.link(origin, '/w/invite', made.token);
    const mailed = origin !== null && this.mailReady();
    if (mailed)
      this.mail.post(
        req.email,
        '작업에 초대받았어요',
        `작업에 초대받았어요. 아래 링크를 열어 받아 주세요 (${Invite.DAYS}일 동안).\n\n${link}\n\n모르는 초대라면 이 메일은 지워도 돼요.`,
      );
    return new InviteSentView(made.line, link, mailed);
  }

  async change(actor: Actor, req: GrantChangeInput): Promise<GrantLineView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new GrantRepository(tx);
      const grant = await repo.lock(spaceId, req.id);
      grant.assertVersion(req.version);
      if (req.remove) grant.remove(new Date());
      else if (req.role !== null) grant.changeRole(req.role);
      await repo.save(grant);
      return grant.view(null);
    });
  }

  async decide(actor: Actor, req: GrantDecideInput): Promise<GrantLineView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new GrantRepository(tx);
      const grant = await repo.lock(spaceId, req.id);
      grant.assertVersion(req.version);
      grant.decide(req.approve, new Date());
      await repo.save(grant);
      return grant.view(null);
    });
  }

  /** 참여 링크 열기: 그 대상의 앞 링크는 끈다 */
  async openLink(actor: Actor, req: JoinLinkInput): Promise<JoinLinkOpenedView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const target = req.target;
    await this.assertTarget(actor, target);
    const origin = await this.gate.siteOrigin();
    return this.transaction(async (tx) => {
      const repo = new JoinLinkRepository(tx);
      const now = new Date();
      for (const old of await repo.live(target)) {
        old.disable(now);
        await repo.save(old);
      }
      const link = JoinLink.open(spaceId, target, req.role, now);
      await repo.save(link);
      return link.opened(GrantService.link(origin, '/w/join', link.token ?? ''));
    });
  }

  async closeLink(actor: Actor, req: LinkIdInput): Promise<void> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const repo = new JoinLinkRepository(tx);
      const link = await repo.lock(spaceId, req.id);
      link.disable(new Date());
      await repo.save(link);
    });
  }

  /** 대상이 이 공간의 열린 작업 · 보관하지 않은 프로젝트인가 (아니면 404 · 422) */
  private async assertTarget(actor: Actor, target: GrantTarget): Promise<void> {
    if (target.roomId !== null) await this.rooms.assertOpen(actor, target.roomId);
    if (target.projectId !== null) await this.projects.assertLive(actor, target.projectId);
  }

  private mailReady(): boolean {
    try {
      this.mail.assertReady();
      return true;
    } catch {
      return false;
    }
  }

  /** 사이트 주소가 있으면 전체 주소, 없으면 경로 (콘솔이 지금 주소 앞에 붙인다) */
  private static link(origin: string | null, path: string, token: string): string {
    return `${origin ?? ''}${path}?t=${encodeURIComponent(token)}`;
  }
}
