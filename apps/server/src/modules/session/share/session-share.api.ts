import { Body, Controller, Get, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { SessionShareUndoInput } from './session-share.input';
import { SessionShareQuery } from './session-share.query';
import { SessionShareService } from './session-share.service';
import type { SessionWithheldView } from './session-share.view';

// 사람의 AI 도구에 보내지 않는 세션 (F3, docs/세션.md 11장): 세션 화면에서 보고 되돌린다. 주인만
@Controller('api/sessions')
export class SessionShareController {
  constructor(
    private readonly query: SessionShareQuery,
    private readonly service: SessionShareService,
  ) {}

  /** 지금 보내지 않는 세션 */
  @Get('withheld')
  withheld(@CurrentActor() actor: Actor): Promise<SessionWithheldView> {
    return this.query.withheld(actor);
  }

  /** { requestId, sessionId } → 다시 보내기. 답은 남은 목록 */
  @Post('share-undo')
  undo(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<SessionWithheldView> {
    return this.service.undo(actor, SessionShareUndoInput.from(body));
  }
}
