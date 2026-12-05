import { BaseEntity, DomainEvent, RuleViolation, TableEntity } from '../../platform';
import { CommentView } from '../item/item.view';
import type { CommentNew, CommentRow } from '../workshop.tables';

// 작업의 댓글 하나 (workshop.comments, docs/작업장.md 12.2): 작업 전체나 판 하나에, 화면이 정한 자리(anchor)와 함께.
// 지우지 않고 끝냄(resolved)만 한다 (원칙 2)
export class Comment extends TableEntity<CommentRow, CommentNew> {
  static readonly CHANGED = 'workshop.comment.changed';
  private static readonly ANCHOR_MAX = 1000;

  static open(
    fields: { spaceId: string; roomId: string; itemVersionId: string | null },
    body: string,
    anchor: Readonly<Record<string, unknown>> | null,
    by: [CommentRow['by_kind'], string | null],
    now: Date,
    reviewId: string | null = null,
  ): Comment {
    const text = body.trim();
    if (text.length < 1 || text.length > 2000)
      throw new RuleViolation('댓글은 1~2000자예요').because('comment_body');
    if (anchor !== null && JSON.stringify(anchor).length > Comment.ANCHOR_MAX)
      throw new RuleViolation('자리 정보가 너무 커요').because('comment_anchor');
    const comment = new Comment(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        room_id: fields.roomId,
        item_version_id: fields.itemVersionId,
        anchor,
        body: text,
        by_kind: by[0],
        by_id: by[1],
        resolved_at: null,
        review_id: reviewId,
        created_at: now,
      },
      true,
    );
    comment.touch();
    return comment;
  }

  static restore(row: CommentRow): Comment {
    return new Comment(row);
  }

  get roomId(): string {
    return this.row.room_id;
  }

  /** 쓴 사람 (끝낼 수 있는지 RoomSeat가 본다) */
  get author(): Readonly<Pick<CommentRow, 'by_kind' | 'by_id'>> {
    return { by_kind: this.row.by_kind, by_id: this.row.by_id };
  }

  /** 끝내기 · 되돌리기 */
  resolve(resolved: boolean, now: Date): void {
    this.put('resolved_at', resolved ? now : null);
    this.touch();
  }

  view(): CommentView {
    return new CommentView(this.row);
  }

  private touch(): void {
    this.record(
      new DomainEvent(Comment.CHANGED, 1, this.row.space_id, {
        roomId: this.row.room_id,
        commentId: this.id,
      }),
    );
  }
}
