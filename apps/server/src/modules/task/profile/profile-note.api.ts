import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor, VersionInput } from '../../platform';
import { AddProfileNoteInput } from './profile-note.input';
import { ProfileNoteQuery } from './profile-note.query';
import { ProfileNoteService } from './profile-note.service';
import type { ProfileListView, ProfileNoteView } from './profile-note.view';

// 나에 대한 기록 (설정 › 기록, Moida 2 S4b). 관리자만 (Service · Query 첫 줄에서 확인).
// 관리자는 여기서 바로 쓰고 · 끝내고 · 지운다. AI는 propose_setting profile로 제안하고 관리자가 승인한다
@Controller('api/profile')
export class ProfileNoteController {
  constructor(
    private readonly query: ProfileNoteQuery,
    private readonly service: ProfileNoteService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<ProfileListView> {
    return this.query.list(actor);
  }

  /** 한 줄 쓰기 { requestId, block, body } */
  @Post('notes')
  async add(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<ProfileNoteView> {
    return (await this.service.add(actor, AddProfileNoteInput.from(body))).view();
  }

  /** 끝내기 { version } */
  @Post('notes/:id/end')
  @HttpCode(200)
  async end(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ProfileNoteView> {
    return (await this.service.end(actor, VersionInput.from(id, body))).view();
  }

  /** 완전히 지우기 { version } */
  @Delete('notes/:id')
  @HttpCode(204)
  async remove(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<void> {
    await this.service.remove(actor, VersionInput.from(id, body));
  }
}
