import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  type Actor,
  CurrentActor,
  type HttpResponse,
  type HttpUpload,
  VersionInput,
} from '../../platform';
import {
  EditPlaceInput,
  FileContentInput,
  ReviseFileInput,
  SaveDocInput,
  UploadFileInput,
} from './drive.input';
import { DriveContent, DriveQuery } from './drive.query';
import type { DriveDocView, DriveFileDetailView, DriveFileView } from './drive.view';
import { DriveFileService } from './drive-file.service';

// 파일 D1 (2026-12-11, 관리자만): 파일 올리기 · 새 버전 · 보기 · 내려받기 · 이름과 자리 · 휴지통. D2: 문서 읽기 · 버전 저장.
// 올리기 본문은 파일 그대로 (application/octet-stream), 받는 쪽(BlobStore.saveStream)이 흘려 읽는다
@Controller('api/drive/files')
export class DriveFileController {
  constructor(
    private readonly query: DriveQuery,
    private readonly service: DriveFileService,
  ) {}

  @HttpCode(201)
  @Post()
  upload(
    @CurrentActor() actor: Actor,
    @Query() query: unknown,
    @Req() req: HttpUpload,
  ): Promise<DriveFileView> {
    return this.service.upload(
      actor,
      UploadFileInput.from(query),
      req,
      DriveFileController.sizeOf(req),
    );
  }

  @HttpCode(201)
  @Post(':id/revisions')
  revise(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
    @Req() req: HttpUpload,
  ): Promise<DriveFileView> {
    return this.service.revise(
      actor,
      ReviseFileInput.from(id, query),
      req,
      DriveFileController.sizeOf(req),
    );
  }

  @Get(':id')
  file(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<DriveFileDetailView> {
    return this.query.file(actor, FileContentInput.from(id, {}));
  }

  @Get(':id/doc')
  doc(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<DriveDocView> {
    return this.query.doc(actor, FileContentInput.from(id, {}));
  }

  @HttpCode(201)
  @Post(':id/doc-revisions')
  saveDoc(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<DriveFileView> {
    return this.service.saveDoc(actor, SaveDocInput.from(id, body));
  }

  @Get(':id/content')
  async content(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const content = await this.query.content(actor, FileContentInput.from(id, query));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', DriveContent.CSP);
    return new StreamableFile(content.stream, {
      type: content.mime,
      disposition: content.disposition,
      length: content.size,
    });
  }

  @Patch(':id')
  edit(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<DriveFileView> {
    return this.service.edit(actor, EditPlaceInput.file(id, body));
  }

  @HttpCode(200)
  @Post(':id/trash')
  trash(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<DriveFileView> {
    return this.service.trash(actor, VersionInput.from(id, body));
  }

  @HttpCode(200)
  @Post(':id/restore')
  restore(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<DriveFileView> {
    return this.service.untrash(actor, VersionInput.from(id, body));
  }

  private static sizeOf(req: HttpUpload): number | null {
    const length = Number(req.headers['content-length']);
    return Number.isSafeInteger(length) ? length : null;
  }
}
