import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { type Actor, CurrentActor, type HttpRequest, type HttpResponse } from '../../platform';
import { MemberGuard } from '../guard/member.guard';
import { MemberPlace } from '../member/member.input';
import { FeedInput, PreviewTicketInput } from './app-data.input';
import { AdminUploadInput, RowFileInput, UploadFileInput } from './app-file.input';
import { AppFileQuery, type AppFileStream } from './app-file.query';
import { AppFileService } from './app-file.service';
import type { AppFileView } from './app-file.view';

// 앱 표의 그림 (S5 남은 일, 칸 종류 file). 본문은 그림 파일 그대로 (HttpSetup이 …/files의 image/*를 받는다).
// 답은 표의 file 칸에 그대로 넣는 값 { hash, mime, size }.
//   POST api/community/admin/:appId/files   관리자 (기본 도메인)
@Controller('api/community/admin/:appId/files')
export class AppFileAdminController {
  constructor(private readonly files: AppFileService) {}

  @Post()
  @HttpCode(201)
  upload(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Body() body: unknown,
  ): Promise<AppFileView> {
    return this.files.adminUpload(actor, AdminUploadInput.from(appId, body));
  }
}

//   POST api/community/files   회원 (앱 도메인, moida.upload): 회원이 넣을 수 있는 표에 file 칸이 있을 때만
@Controller('api/community/files')
@UseGuards(MemberGuard)
export class AppFileMemberController {
  constructor(private readonly files: AppFileService) {}

  @Post()
  @HttpCode(201)
  upload(
    @CurrentActor() actor: Actor,
    @Body() body: unknown,
    @Req() req: HttpRequest,
  ): Promise<AppFileView> {
    return this.files.memberUpload(actor, MemberPlace.from(req), UploadFileInput.from(body));
  }
}

// 그림 보기 (누구나): 공개한 줄의 file 칸 하나. 웹이 앱 화면(/<앱>/_/file/<표>/<줄>/<칸>)에 넘긴다.
//   GET api/community/file/:appId/:table/:id/:column                 보이는 앱 (방문자에게는 공개 앱)
//   GET api/community/file/preview/:ticket/:table/:id/:column        미리 보기 토큰의 앱 (방문자와 같은 줄)
// 브라우저가 형식을 짐작하지 못하게 하고(nosniff), 그림 안의 무엇도 돌지 않게 sandbox
@Controller('api/community/file')
export class AppFileController {
  constructor(private readonly files: AppFileQuery) {}

  @Get('preview/:ticket/:table/:id/:column')
  async preview(
    @CurrentActor() actor: Actor,
    @Param('ticket') ticket: string,
    @Param('table') table: string,
    @Param('id') id: string,
    @Param('column') column: string,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const file = await this.files.previewFile(
      actor,
      PreviewTicketInput.from(ticket).ticket,
      RowFileInput.from(table, id, column),
    );
    return AppFileController.send(res, file, 'private, no-store');
  }

  @Get(':appId/:table/:id/:column')
  async file(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Param('table') table: string,
    @Param('id') id: string,
    @Param('column') column: string,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const file = await this.files.publicFile(
      actor,
      FeedInput.from(appId).appId,
      RowFileInput.from(table, id, column),
    );
    // 줄을 내리면 보이지 않아야 해서 짧게만 담아 둔다
    return AppFileController.send(res, file, 'public, max-age=300');
  }

  private static send(res: HttpResponse, file: AppFileStream, cache: string): StreamableFile {
    res.setHeader('Cache-Control', cache);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return new StreamableFile(file.stream, {
      type: file.mime,
      disposition: 'inline',
      length: file.size,
    });
  }
}
