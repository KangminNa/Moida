import { TableRepository } from '../../platform';
import { comments } from '../workshop.schema';
import type { CommentRow } from '../workshop.tables';
import { Comment } from './comment';

// workshop.comments ↔ Comment
export class CommentRepository extends TableRepository<CommentRow, Comment> {
  protected readonly table = comments;
  protected readonly noun = '댓글';

  protected toEntity(row: CommentRow): Comment {
    return Comment.restore(row);
  }

  /** 그 판이 이 작업의 것인가 (다른 작업의 판에 댓글을 달지 않게) */
  async versionIn(roomId: string, versionId: string): Promise<boolean> {
    const rows = await this.sql`
      SELECT 1 FROM workshop.item_versions v JOIN workshop.items i ON i.id = v.item_id
      WHERE v.id = ${versionId} AND i.room_id = ${roomId}`;
    return rows.length > 0;
  }
}
