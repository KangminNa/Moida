import { Body, Controller, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor, SameSiteGuard } from '../../platform';
import type { CommentView } from '../item/item.view';
import { RoomIdInput } from '../room/room.input';
import { CommentInput, ResolveInput } from './comment.input';
import { CommentService } from './comment.service';

// 작업의 댓글 (docs/작업장.md 12.4 · 12.5). 주인과 회원이 같은 길 (읽기는 GET api/rooms/:id/board)
//   POST  api/rooms/:id/comments   { body, itemVersionId?, anchor? } → 댓글 (comment 권한 이상)
//   PATCH api/room-comments/:id    { version, resolved } → 댓글 (주인 · edit 이상 · 쓴 사람)
@Controller('api')
@UseGuards(SameSiteGuard)
export class CommentController {
  constructor(private readonly service: CommentService) {}

  @Post('rooms/:id/comments')
  create(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<CommentView> {
    return this.service.create(actor, RoomIdInput.from(id).id, CommentInput.from(body));
  }

  @Patch('room-comments/:id')
  resolve(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<CommentView> {
    return this.service.resolve(actor, ResolveInput.from(id, body));
  }
}
