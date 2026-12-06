import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  type Actor,
  CurrentActor,
  type HttpResponse,
  type HttpUpload,
  SameSiteGuard,
} from '../../platform';
import { RoomIdInput } from '../room/room.input';
import {
  FromOutputInput,
  ItemIdInput,
  LinkInput,
  PenpotApplyInput,
  PenpotImportInput,
  PostInput,
  UploadInput,
  VersionFileInput,
  WriteInput,
} from './item.input';
import { ItemQuery } from './item.query';
import { ItemService } from './item.service';
import type { ItemBoardView, ItemView, PenpotFileListView } from './item.view';
import { PenpotImportService } from './penpot-import.service';

// 작업의 결과물 · 판 (docs/작업장.md 12.4 · 12.5). 주인(콘솔)과 회원(/w)이 같은 길을 쓴다: 누가 무엇을 하는지는 RoomSeat.
// 참여하지 않은 작업 · 결과물은 404, 권한이 모자라면 403 room_role, 보관한 작업에 쓰면 422 room_archived.
// 쓰기는 같은 사이트에서만 (SameSiteGuard, 주인의 로그인 쿠키는 ActorGuard도 본다)
//   GET  api/rooms/:id/board             → { items: [{ …, versions: [판, 본문 없이] }], comments }
//   POST api/rooms/:id/posts             { requestId, title, body } → 결과물 (디자인 · 글 작업)
//   POST api/rooms/:id/links             { requestId, title?, kind, url, state?, itemId?, note? } → 결과물 (코드 작업, C)
//   POST api/rooms/:id/files?name=&itemId=&note=  본문은 파일 그대로 → 결과물 (20MB · 작업 2GB · 회원 1GB)
//   POST api/rooms/:id/outputs           { requestId, outputId, itemId? } → 결과물 (주인만: 내 결과물을 판으로)
//   GET  api/room-items/:id              → 결과물과 모든 판 (글은 본문까지)
//   POST api/room-items/:id/versions     { version, body, title?, note? } → 결과물 (글의 새 판, 같은 판 위면 409)
//   GET  api/room-versions/:id/file?view=1  → 파일 (nosniff · sandbox CSP, HTML 시안은 view=1일 때 격리해서 연다)
//        ?part=source                     → Penpot 판의 .penpot 묶음 (내려받기)
//        ?page=N                          → 카드뉴스 판의 N번째 장 PNG (W4b)
//   GET  api/rooms/:id/penpot/files       → { files: [{ fileId, name, revn, modifiedAt, itemId, lastRevn, newer, aiFor }] } (W2d, aiFor W3f-1)
//   POST api/rooms/:id/penpot/import      { requestId, fileId, note? } → 결과물 (edit 이상, 같은 revn 409 penpot_same)
//   POST api/room-items/:id/penpot/apply  { requestId, version } → 결과물 (K2c: AI 사본을 본 파일로. 사람 · edit 이상,
//        422 no_ai_copy · 409 design_busy · penpot_moved · penpot_taken · 502 penpot_apply)
@Controller('api')
@UseGuards(SameSiteGuard)
export class ItemController {
  constructor(
    private readonly query: ItemQuery,
    private readonly service: ItemService,
    private readonly penpot: PenpotImportService,
  ) {}

  @Get('rooms/:id/board')
  board(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ItemBoardView> {
    return this.query.board(actor, RoomIdInput.from(id).id);
  }

  @Post('rooms/:id/posts')
  post(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ItemView> {
    return this.service.post(actor, RoomIdInput.from(id).id, PostInput.from(body));
  }

  /** 코드 작업의 링크 (C): PR · 미리 보기 · 브랜치 */
  @Post('rooms/:id/links')
  link(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ItemView> {
    return this.service.link(actor, RoomIdInput.from(id).id, LinkInput.from(body));
  }

  @Post('rooms/:id/files')
  upload(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
    @Req() req: HttpUpload,
  ): Promise<ItemView> {
    const length = Number(req.headers['content-length']);
    return this.service.upload(
      actor,
      RoomIdInput.from(id).id,
      UploadInput.from(query),
      req,
      Number.isSafeInteger(length) ? length : null,
    );
  }

  @Post('rooms/:id/outputs')
  fromOutput(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ItemView> {
    return this.service.fromOutput(actor, RoomIdInput.from(id).id, FromOutputInput.from(body));
  }

  @Get('rooms/:id/penpot/files')
  penpotFiles(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<PenpotFileListView> {
    return this.penpot.files(actor, RoomIdInput.from(id).id);
  }

  @Post('rooms/:id/penpot/import')
  penpotImport(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ItemView> {
    return this.penpot.import(actor, RoomIdInput.from(id).id, PenpotImportInput.from(body));
  }

  @Post('room-items/:id/penpot/apply')
  @HttpCode(200)
  penpotApply(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ItemView> {
    return this.penpot.apply(actor, PenpotApplyInput.from(id, body));
  }

  @Get('room-items/:id')
  detail(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ItemView> {
    return this.query.detail(actor, ItemIdInput.from(id).id);
  }

  @Post('room-items/:id/versions')
  write(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ItemView> {
    return this.service.write(actor, WriteInput.from(id, body));
  }

  @Get('room-versions/:id/file')
  async file(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const file = await this.query.file(actor, VersionFileInput.from(id, query));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', file.csp);
    return new StreamableFile(file.stream, {
      type: file.mime,
      disposition: file.disposition,
      length: file.size,
    });
  }
}
