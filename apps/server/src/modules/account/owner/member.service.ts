import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AttemptLimiter,
  BaseService,
  Conflict,
  Database,
  NotFound,
  PasswordHasher,
  RuleViolation,
} from '../../platform';
import { Invite } from './invite';
import { InviteRepository } from './invite.repository';
import type { InviteInput, JoinInput, MemberIdInput } from './member.input';
import { MemberQuery } from './member.query';
import { Owner, type WebSession } from './owner';
import { OwnerRepository } from './owner.repository';
import { PasswordPolicy } from './password.policy';

// 팀원 쓰기 (O5a 2026-12-23, docs/팀.md): 초대 · 취소 · 내보내기는 관리자만, 들어오기는 초대 링크를 가진 사람이 한 번.
// 비밀번호 계산은 느려서 트랜잭션 밖에서 한다
@Injectable()
export class MemberService extends BaseService {
  /** 들어오기는 한 곳에서 1분에 10번까지 (비밀번호 계산이 무겁다) */
  private readonly joins = new AttemptLimiter(10, 60_000);

  constructor(
    db: Database,
    private readonly query: MemberQuery,
    private readonly passwords: PasswordPolicy,
    private readonly hasher: PasswordHasher,
  ) {
    super(db);
  }

  /** 초대 링크 하나. 첫 초대는 지금까지의 세션이 팀에게 보인다는 확인을 받은 뒤에만 */
  async invite(actor: Actor, req: InviteInput): Promise<Invite> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const store = new InviteRepository(tx);
      const now = new Date();
      if (!req.confirmed && !(await store.any(spaceId)))
        throw new RuleViolation(
          '초대하면 지금까지 모은 세션을 팀원이 볼 수 있어요. 확인해 주세요',
        ).because('confirm_open');
      if ((await store.openCount(spaceId, now)) >= Invite.OPEN_MAX)
        throw new RuleViolation(
          `쓰지 않은 초대가 ${Invite.OPEN_MAX}개예요. 먼저 취소해 주세요`,
        ).because('too_many_invites');
      const invite = Invite.open(spaceId, actor.id ?? '', now);
      await store.save(invite);
      return invite;
    });
  }

  async cancel(actor: Actor, req: MemberIdInput): Promise<void> {
    actor.assertOwner();
    await this.transaction(async (tx) => {
      const store = new InviteRepository(tx);
      const invite = await store.lock(actor.requireSpace(), req.id);
      invite.cancel(new Date());
      await store.save(invite);
    });
  }

  /** 초대로 들어온다: 계정을 만들고 바로 로그인된다 */
  async join(actor: Actor, req: JoinInput, ip: string, userAgent: string): Promise<WebSession> {
    this.joins.hit(AttemptLimiter.place(ip));
    await this.query.join(actor, req.token);
    this.passwords.check(req.email, req.password);
    const hash = await this.hasher.hash(req.password);
    return this.transaction(async (tx) => {
      const invites = new InviteRepository(tx);
      const invite = await invites.lockByToken(req.token);
      if (!invite) throw new NotFound('없는 초대 링크예요');
      const owners = new OwnerRepository(tx);
      const now = new Date();
      const member = Owner.join(invite.spaceId, req.email, hash, req.displayName, now);
      invite.use(member.id, now);
      const session = member.startSession(ip, userAgent, now, 'invite');
      await owners.save(member);
      await invites.save(invite);
      return session;
    });
  }

  /** 내보내기: 로그인과 기기가 바로 끝난다. 남긴 세션 · 대화는 그대로 */
  async remove(actor: Actor, req: MemberIdInput): Promise<void> {
    actor.assertOwner();
    if (req.id === actor.id) throw new Conflict('관리자는 내보낼 수 없어요');
    await this.transaction(async (tx) => {
      const owners = new OwnerRepository(tx);
      const member = await owners.findById(req.id);
      if (!member) throw new NotFound('팀원을 찾을 수 없어요');
      member.leave(new Date());
      await owners.save(member);
    });
  }
}
