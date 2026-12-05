import { Body, Controller, Get, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import { type Actor, CurrentActor, type HttpResponse } from '../../platform';
import { RoomIdInput } from '../room/room.input';
import { PenpotTokenInput } from './penpot.input';
import { PenpotQuery } from './penpot.query';
import type { PenpotSettingsView } from './penpot.view';
import { PenpotSettingService } from './penpot-setting.service';
import { PenpotSyncService } from './penpot-sync.service';

// Penpot 설정 (docs/작업장.md 13.7). 관리자만
//   GET  api/penpot-settings          → { url, tokenSet, profileEmail, checkedAt, error, version, members }
//   PUT  api/penpot-settings          { token | null, version | null(처음) }
//   POST api/penpot-settings/check    토큰으로 Penpot의 내 프로필을 읽어 본다
@Controller('api/penpot-settings')
export class PenpotSettingsController {
  constructor(
    private readonly query: PenpotQuery,
    private readonly service: PenpotSettingService,
  ) {}

  @Get()
  read(@CurrentActor() actor: Actor): Promise<PenpotSettingsView> {
    return this.query.settings(actor);
  }

  @Put()
  save(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<PenpotSettingsView> {
    return this.service.save(actor, PenpotTokenInput.from(body));
  }

  @HttpCode(200)
  @Post('check')
  check(@CurrentActor() actor: Actor): Promise<PenpotSettingsView> {
    return this.service.check(actor);
  }
}

// Penpot로 열기 (관리자 · 참여한 회원, 아니면 404): 디자인 작업의 Penpot 팀으로 302.
//   GET api/rooms/:id/penpot   들어간 사람은 그 프로젝트, 아직이면 Penpot의 초대 받기 화면 (로그인은 OIDC로)
@Controller('api/rooms')
export class RoomPenpotController {
  constructor(private readonly sync: PenpotSyncService) {}

  @Get(':id/penpot')
  async open(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Res() res: HttpResponse,
  ): Promise<void> {
    res.redirect(302, await this.sync.open(actor, RoomIdInput.from(id).id));
  }
}
