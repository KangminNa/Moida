import { Controller, Get, Res, StreamableFile } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { CurrentActor } from '../http/current-actor';
import type { HttpResponse } from '../http/http-types';
import { ArchiveQuery } from './archive.query';

// 백업: 보관 형식 그대로의 zip (주인만). 내려받는 파일이라 JSON 응답이 아니다. 흘려 보낸다 (작업장 W5)
@Controller('api/archive.zip')
export class ArchiveController {
  private static readonly FILE_NAME = 'moida-archive.zip';

  constructor(private readonly archive: ArchiveQuery) {}

  @Get()
  async download(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const zip = await this.archive.zip(actor);
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(zip.stream, {
      type: 'application/zip',
      disposition: `attachment; filename="${ArchiveController.FILE_NAME}"`,
      length: zip.size,
    });
  }
}
