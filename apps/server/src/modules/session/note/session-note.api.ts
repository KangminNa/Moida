import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { SessionNoteEditInput } from './session-note.input';
import { SessionNoteQuery } from './session-note.query';
import { SessionNoteService } from './session-note.service';
import type { SessionNoteListView } from './session-note.view';

// 지난 세션의 결론 (docs/세션.md 13장): 세션 화면에서 보고 고치고 끈다
@Controller('api')
export class SessionNoteController {
  constructor(
    private readonly query: SessionNoteQuery,
    private readonly service: SessionNoteService,
  ) {}

  @Get('sessions/:id/notes')
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<SessionNoteListView> {
    return this.query.list(actor, id);
  }

  /** { requestId, version, text } 글 고치기 · { requestId, version, on } 켜고 끄기. 답은 그 세션의 목록 */
  @Patch('session-notes/:id')
  edit(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<SessionNoteListView> {
    return this.service.edit(actor, id, SessionNoteEditInput.from(body));
  }
}
