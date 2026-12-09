import { type Actor, RuleViolation } from '../../platform';
import type { ItemVersionRow, RoomRow } from '../workshop.tables';

// 작업 안에서 쓰는 사람의 자리 (docs/작업장.md 12.2): 관리자는 모든 일, 에이전트는 그 일의 작업에서만 (W1b-3).
// 작업장 회원은 없앴다 (2026-12-09, 작업장.md 20장). 자리는 RoomQuery.seat가 만든다 (다른 작업은 거기서 404)
export class RoomSeat {
  private constructor(
    readonly room: Readonly<RoomRow>,
    /** 쓴 사람 (판 · 댓글의 by_kind · by_id) */
    readonly by: [ItemVersionRow['by_kind'], string | null],
  ) {}

  static owner(room: Readonly<RoomRow>, ownerId: string | null): RoomSeat {
    return new RoomSeat(room, ['owner', ownerId]);
  }

  /** 에이전트 (W1b-3): 그 일이 가리키는 작업에서 판 · 댓글을 더한다. 남의 판을 고치는 길은 없다 (W-D8) */
  static agent(room: Readonly<RoomRow>, agentId: string): RoomSeat {
    return new RoomSeat(room, ['agent', agentId]);
  }

  /** 읽을 공간: 관리자 · 에이전트의 공간 (그 밖은 401) */
  static spaceOf(actor: Actor): string {
    return actor.requireSpace();
  }

  /** 글은 디자인 · 글 · 브라우저 작업에만 (옛 blog와 design, C: 디자인 작업이 글 작업을 함께 맡는다, K2b: 브라우저 작업의 조사 글) */
  assertPosts(): void {
    if (this.room.kind === 'code')
      throw new RuleViolation('글은 디자인 · 브라우저 작업에만 써요').because('room_kind');
  }

  /** 링크(PR · 미리 보기 · 브랜치)는 코드 작업에만 (C) */
  assertLinks(): void {
    if (this.room.kind !== 'code')
      throw new RuleViolation('링크는 코드 작업에만 올려요').because('room_kind');
  }
}
