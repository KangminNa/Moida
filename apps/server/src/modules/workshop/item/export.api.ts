import { Controller, Get, Param, Res, StreamableFile } from '@nestjs/common';
import { type Actor, CurrentActor, type HttpResponse } from '../../platform';
import { RoomIdInput } from '../room/room.input';
import { ItemIdInput } from './item.input';
import { ItemExport, ItemExportQuery } from './item-export.query';

// 결과물 내보내기 (작업장 W4d, docs/작업장.md 15.4). 받아 가기만 (승인 없음), 늘 내려받기 · nosniff · 아무것도 열지 않는 CSP.
//   GET api/room-versions/:id/export  → 글: .md, 카드뉴스: .zip (장마다 PNG + slots.json). 보기 권한 이상, 그 밖 종류 422 export_kind
//   GET api/rooms/:id/export          → .zip (room.md + 결과물마다 마지막 버전). 관리자 · 편집 권한 이상, 500MB 넘으면 413 export_too_large
// 참여하지 않은 작업은 404, 에이전트는 403
@Controller('api')
export class ExportController {
  constructor(private readonly query: ItemExportQuery) {}

  @Get('room-versions/:id/export')
  async version(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    return ExportController.send(res, await this.query.version(actor, ItemIdInput.from(id)));
  }

  @Get('rooms/:id/export')
  async room(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    return ExportController.send(
      res,
      await this.query.room(actor, RoomIdInput.from(id), new Date()),
    );
  }

  private static send(res: HttpResponse, file: ItemExport): StreamableFile {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', ItemExport.CSP);
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(file.stream, {
      type: file.mime,
      disposition: file.disposition,
      length: file.size,
    });
  }
}
