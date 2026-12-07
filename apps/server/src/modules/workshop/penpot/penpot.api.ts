import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { type Actor, CurrentActor, type HttpResponse } from '../../platform';
import { ItemIdInput } from '../item/item.input';
import { RoomIdInput } from '../room/room.input';
import { PenpotTokenInput } from './penpot.input';
import { PenpotQuery } from './penpot.query';
import type { DesignFileListView, PenpotSettingsView } from './penpot.view';
import { PenpotFileQuery } from './penpot-file.query';
import { PenpotSettingService } from './penpot-setting.service';
import { PenpotSyncService } from './penpot-sync.service';

// Penpot 설정 (docs/작업장.md 13.7). 관리자만
//   GET  api/penpot-settings          → { url, tokenSet, profileEmail, checkedAt, error, version, members }
//   PUT  api/penpot-settings          { token | null, version | null(처음) }
//   POST api/penpot-settings/check    토큰으로 Penpot의 내 프로필을 읽어 본다 (Moda가 연결돼 있으면 그 토큰도)
//   POST   api/penpot-settings/moda   Moda 에이전트 연결 (W3f-0): 서버 브라우저로 Penpot에 Moda로 로그인해 토큰 · MCP 키를 받는다.
//                                     422 penpot_off(주소 · 관리자 토큰 없음) · browser_off · penpot_old(2.19보다 옛 판)
//   DELETE api/penpot-settings/moda   Moda 연결 끊기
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

  @HttpCode(200)
  @Post('moda')
  connectModa(@CurrentActor() actor: Actor): Promise<PenpotSettingsView> {
    return this.service.connectModa(actor);
  }

  @Delete('moda')
  forgetModa(@CurrentActor() actor: Actor): Promise<PenpotSettingsView> {
    return this.service.forgetModa(actor);
  }
}

// Penpot로 열기 (관리자 · 참여한 회원, 아니면 404). GET은 읽기만 (GET 정리 G4, 2026-12-06):
//   GET  api/rooms/:id/penpot        들어간 사람은 그 프로젝트, 아직이면 Penpot의 초대 받기 화면으로 302 (로그인은 OIDC로).
//                                    팀 · 초대가 아직 없으면 409 penpot_not_ready
//   POST api/rooms/:id/penpot/sync   팀이 없으면 만들고 참여를 맞춘다 (화면의 "Penpot로 열기"가 먼저 부른다)
@Controller('api/rooms')
export class RoomPenpotController {
  constructor(
    private readonly query: PenpotQuery,
    private readonly sync: PenpotSyncService,
  ) {}

  @Get(':id/penpot')
  async open(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Res() res: HttpResponse,
  ): Promise<void> {
    res.redirect(302, await this.query.openUrl(actor, RoomIdInput.from(id).id));
  }

  @HttpCode(204)
  @Post(':id/penpot/sync')
  prepare(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<void> {
    return this.sync.prepare(actor, RoomIdInput.from(id).id);
  }
}

// 콘솔의 Penpot 화면 (U4c 2026-12-07, docs/작업장.md 19.11). 관리자만
//   GET api/design-files              → { connected, files: [{ itemId, title, roomId, roomName, projectId, thumbVersionId, hasFile, hasAiCopy, updatedAt }] }
//   GET api/design-files/:id/open     → 302 그 파일의 Penpot 편집기 (?copy=1이면 AI 사본). 422 penpot_off · 409 penpot_not_ready · no_ai_copy
@Controller('api/design-files')
export class PenpotFileController {
  constructor(private readonly files: PenpotFileQuery) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<DesignFileListView> {
    return this.files.list(actor);
  }

  @Get(':id/open')
  async open(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query('copy') copy: string | undefined,
    @Res() res: HttpResponse,
  ): Promise<void> {
    res.redirect(302, await this.files.openUrl(actor, ItemIdInput.from(id).id, copy === '1'));
  }
}
