import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, NotFound } from '../../platform';
import { ItemQuery } from '../item/item.query';
import type { CommentView } from '../item/item.view';
import { ReviewQuery } from '../review/review.query';
import { RoomQuery } from '../room/room.query';
import { Comment } from './comment';
import type { CommentInput, ResolveInput } from './comment.input';
import { CommentRepository } from './comment.repository';

// 댓글 쓰기 (docs/작업장.md 12.2 · 12.4 · 12.5): 댓글 권한(comment) 이상이 쓰고,
// 끝내기는 주인 · 고칠 권한 이상 · 쓴 사람 (RoomSeat.assertMayResolve). 보관한 작업에는 쓰지 않는다
@Injectable()
export class CommentService extends BaseService {
  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly items: ItemQuery,
    private readonly reviews: ReviewQuery,
  ) {
    super(db);
  }

  async create(actor: Actor, roomId: string, req: CommentInput): Promise<CommentView> {
    // 검토 에이전트의 교정 (W3e-2): 그 일의 열린 검토여야 (아니면 404 · 409)
    if (req.reviewId !== null) await this.reviews.openFor(actor, req.reviewId, roomId);
    const seat = await this.rooms.seat(actor, roomId, true);
    seat.assertMay('comment');
    return this.transaction(async (tx) => {
      const repo = new CommentRepository(tx);
      if (req.itemVersionId !== null && !(await repo.versionIn(seat.room.id, req.itemVersionId)))
        throw new NotFound('없는 판이에요');
      const comment = Comment.open(
        { spaceId: seat.room.space_id, roomId: seat.room.id, itemVersionId: req.itemVersionId },
        req.body,
        req.anchor,
        seat.by,
        new Date(),
        req.reviewId,
      );
      await repo.save(comment);
      return comment.view();
    });
  }

  /** 에이전트 (MCP room_comment, W1b-3): 그 일의 작업에 (검토 에이전트의 교정) */
  async createForWork(actor: Actor, req: CommentInput): Promise<CommentView> {
    return this.create(actor, await this.rooms.workRoom(actor), req);
  }

  async resolve(actor: Actor, req: ResolveInput): Promise<CommentView> {
    const seat = await this.rooms.seat(actor, await this.items.commentRoom(actor, req.id), true);
    return this.transaction(async (tx) => {
      const repo = new CommentRepository(tx);
      const comment = await repo.lock(seat.room.space_id, req.id);
      if (comment.roomId !== seat.room.id) throw new NotFound('없는 댓글이에요');
      seat.assertMayResolve(comment.author);
      comment.assertVersion(req.version);
      comment.resolve(req.resolved, new Date());
      await repo.save(comment);
      return comment.view();
    });
  }
}
