import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, NotFound } from '../../platform';
import { DesignQuery } from '../design/design.query';
import { ItemQuery } from '../item/item.query';
import type { CommentView } from '../item/item.view';
import { PenpotGateway } from '../penpot/penpot.gateway';
import { PenpotQuery } from '../penpot/penpot.query';
import { ReviewQuery } from '../review/review.query';
import { RoomQuery } from '../room/room.query';
import { Comment } from './comment';
import type { CommentInput, DesignCommentInput, ResolveInput } from './comment.input';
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
    private readonly designs: DesignQuery,
    private readonly penpotQuery: PenpotQuery,
    private readonly penpot: PenpotGateway,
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

  /**
   * AI의 디자인 댓글 (MCP room_design_comment, W3f-1): 원본 Penpot 파일의 보드 위 자리에 Moda 에이전트로 남기고
   * 같은 글을 Moida 댓글(anchor.penpot)로. Penpot 호출은 트랜잭션 밖에서 먼저, 실패하면 아무것도 남기지 않는다
   */
  async createDesign(actor: Actor, req: DesignCommentInput): Promise<CommentView> {
    const target = await this.designs.target(actor, req.itemId);
    const roomId = target.seat.room.id;
    if (req.comment.reviewId !== null)
      await this.reviews.openFor(actor, req.comment.reviewId, roomId);
    const keys = await this.penpotQuery.moda(actor, target.seat.room.space_id);
    await this.penpot.commentOn(
      keys.token,
      {
        fileId: String(target.item.penpot_file_id),
        pageId: req.pageId,
        frameId: req.boardId,
        x: req.x,
        y: req.y,
      },
      req.comment.body,
    );
    return this.create(actor, roomId, req.comment);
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
