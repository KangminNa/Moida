import { type Actor, Forbidden, MemberActor, RuleViolation } from '../../platform';
import type { CommentRow, GrantRow, ItemVersionRow, RoomRow } from '../workshop.tables';
import { RoomAccess } from './room-access.policy';

/** 권한 하나 */
type Role = GrantRow['role'];

// 작업 안에서 쓰는 사람의 자리 (docs/작업장.md 12.2): 주인은 모든 일, 회원은 참여 권한(RoomAccess)만큼.
// 에이전트는 그 일의 작업에서만 (W1b-3). 결과물 · 판 · 댓글의 쓰기가 같은 판단을 쓴다. 자리는 RoomQuery.seat가 만든다 (참여하지 않은 작업은 거기서 404)
export class RoomSeat {
  private static readonly OWN_AI = 'own_ai';

  private constructor(
    readonly room: Readonly<RoomRow>,
    private readonly access: RoomAccess | null,
    /** 쓴 사람 (판 · 댓글의 by_kind · by_id) */
    readonly by: [ItemVersionRow['by_kind'], string | null],
    /** 판의 engine 칸: 회원의 AI(W3d)가 올리면 own_ai, 그 밖은 null */
    readonly engine: string | null = null,
  ) {}

  static owner(room: Readonly<RoomRow>, ownerId: string | null): RoomSeat {
    return new RoomSeat(room, null, ['owner', ownerId]);
  }

  static member(room: Readonly<RoomRow>, access: RoomAccess, memberId: string): RoomSeat {
    return new RoomSeat(room, access, ['member', memberId]);
  }

  /** 회원의 AI (W3d, docs/작업장.md 14.4): 그 회원의 자리 그대로, 올린 판에 회원의 AI라고 남긴다 */
  static memberAi(room: Readonly<RoomRow>, access: RoomAccess, memberId: string): RoomSeat {
    return new RoomSeat(room, access, ['member', memberId], RoomSeat.OWN_AI);
  }

  /** 에이전트 (W1b-3): 그 일이 가리키는 작업에서 판 · 댓글을 더한다. 남의 판을 고치는 길은 없다 (W-D8) */
  static agent(room: Readonly<RoomRow>, agentId: string): RoomSeat {
    return new RoomSeat(room, null, ['agent', agentId]);
  }

  /** 읽을 공간: 주인 · 에이전트는 자기 공간, 회원은 가입한 공간 (회원이 아니면 401) */
  static spaceOf(actor: Actor): string {
    return actor.kind === 'owner' || actor.kind === 'agent'
      ? actor.requireSpace()
      : MemberActor.require(actor).memberSpaceId;
  }

  /** 회원만: 회원마다 세는 한도에 쓴다 */
  get member(): string | null {
    return this.by[0] === 'member' ? this.by[1] : null;
  }

  /** 이 일을 할 권한이 있는가 (주인 · 에이전트는 늘) */
  may(need: Role): boolean {
    return this.access === null || this.access.allows(need);
  }

  /** 이 일을 할 권한이 있는가 (주인은 늘). 없으면 403 */
  assertMay(need: Role): void {
    if (!this.may(need)) throw new Forbidden('room_role', '이 작업에서 할 수 없는 일이에요');
  }

  /** 글은 디자인 · 글 작업에만 (옛 blog와 design, C: 디자인 작업이 글 작업을 함께 맡는다) */
  assertPosts(): void {
    if (this.room.kind !== 'blog' && this.room.kind !== 'design')
      throw new RuleViolation('글은 디자인 · 글 작업에만 써요').because('room_kind');
  }

  /** 링크(PR · 미리 보기 · 브랜치)는 코드 작업에만 (C) */
  assertLinks(): void {
    if (this.room.kind !== 'code')
      throw new RuleViolation('링크는 코드 작업에만 올려요').because('room_kind');
  }

  /** 댓글 끝내기: 주인 · 고칠 권한(edit) 이상 · 그 댓글을 쓴 사람 */
  assertMayResolve(comment: Readonly<Pick<CommentRow, 'by_kind' | 'by_id'>>): void {
    if (this.access === null || this.access.allows('edit')) return;
    if (comment.by_kind === this.by[0] && comment.by_id === this.by[1]) return;
    throw new Forbidden('room_role', '쓴 사람이나 고칠 권한이 있어야 끝낼 수 있어요');
  }
}
