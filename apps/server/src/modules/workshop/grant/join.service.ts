import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Conflict,
  Database,
  MemberActor,
  MemberDirectory,
  NotFound,
} from '../../platform';
import type { JoinResultView } from '../room/room.view';
import { Grant } from './grant';
import type { TokenInput } from './grant.input';
import { GrantRepository } from './grant.repository';
import { GrantTarget } from './grant-target';
import { InviteRepository } from './invite.repository';
import { JoinLinkRepository } from './join-link.repository';

// 참여 쓰기 · 회원 (docs/작업장.md 12.3 · 12.5): 초대 받기(바로 active), 참여 링크로 청하기(주인 승인을 기다림).
// 링크가 끝났거나 · 썼거나 · 다른 주소의 초대면 모두 같은 404 (까닭을 말하지 않는다).
// 같은 대상에 살아 있는 참여가 있으면 409 already_joined (DB 유일 색인도 막는다)
@Injectable()
export class JoinService extends BaseService {
  private static readonly GONE = '끝났거나 맞지 않는 링크예요';

  constructor(
    db: Database,
    private readonly directory: MemberDirectory,
  ) {
    super(db);
  }

  async accept(actor: Actor, req: TokenInput): Promise<JoinResultView> {
    const me = MemberActor.require(actor);
    return this.transaction(async (tx) => {
      const email = (await this.directory.profiles(tx, [me.id])).get(me.id)?.email ?? '';
      const invites = new InviteRepository(tx);
      const invite = await invites.byToken(req.token);
      const now = new Date();
      if (!invite || !invite.usableBy(email, now)) throw new NotFound(JoinService.GONE);
      const grants = new GrantRepository(tx);
      const grant = await grants.lock(me.memberSpaceId, invite.grantId);
      await grants.lockTarget(grant.target);
      if (await grants.liveFor(me.id, grant.target)) throw JoinService.already();
      grant.join(me.id, now);
      invite.use(now);
      await grants.save(grant);
      await invites.save(invite);
      return grant.result();
    });
  }

  async join(actor: Actor, req: TokenInput): Promise<JoinResultView> {
    const me = MemberActor.require(actor);
    return this.transaction(async (tx) => {
      const link = await new JoinLinkRepository(tx).byToken(req.token);
      const now = new Date();
      if (!link || !link.usable(now) || link.spaceId !== me.memberSpaceId)
        throw new NotFound(JoinService.GONE);
      const target = GrantTarget.of(link.target.projectId, link.target.roomId);
      const grants = new GrantRepository(tx);
      await grants.lockTarget(target);
      if (await grants.liveFor(me.id, target)) throw JoinService.already();
      const grant = Grant.request(me.memberSpaceId, target, link.role, me.id, now);
      await grants.save(grant);
      return grant.result();
    });
  }

  private static already(): Conflict {
    return new Conflict('이미 참여했거나 청한 작업이에요').because('already_joined');
  }
}
