import { type Actor, MemberActor } from '../../platform';

// 검색 · 글을 쓰는 사람 (docs/검색.md 13b): 회원이나 관리자. 회원은 횟수를 세고, 관리자는 세지 않는다.
// 그 밖(방문자)은 401 login_required (MemberActor.require)
export class ReaderSeat {
  private constructor(
    readonly spaceId: string,
    /** 회원이면 그 id, 관리자면 null (세지 않는다) */
    readonly readerId: string | null,
  ) {}

  static of(actor: Actor): ReaderSeat {
    if (actor.kind === 'owner') return new ReaderSeat(actor.requireSpace(), null);
    const member = MemberActor.require(actor);
    return new ReaderSeat(member.memberSpaceId, member.id);
  }
}
