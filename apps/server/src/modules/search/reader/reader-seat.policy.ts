import { type Actor, ReaderActor } from '../../platform';

// 검색 · 글을 쓰는 사람 (docs/검색.md 13b): 가입한 사람이나 관리자. 가입한 사람은 횟수를 세고, 관리자는 세지 않는다.
// 그 밖(방문자)은 401 login_required (ReaderActor.require)
export class ReaderSeat {
  private constructor(
    readonly spaceId: string,
    /** 가입한 사람이면 그 id, 관리자면 null (세지 않는다) */
    readonly readerId: string | null,
  ) {}

  static of(actor: Actor): ReaderSeat {
    if (actor.kind === 'owner') return new ReaderSeat(actor.requireSpace(), null);
    const reader = ReaderActor.require(actor);
    return new ReaderSeat(reader.readerSpaceId, reader.id);
  }
}
