import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { type Actor, CurrentActor, type HttpResponse, type HttpUpload } from '../../platform';
import { PageShotIdInput, PageShotUploadInput } from './page-shot.input';
import { PageShotContent, PageShotQuery } from './page-shot.query';
import { PageShotService } from './page-shot.service';
import type { PageShotListView, PageShotView } from './page-shot.view';

// 코드 작업의 화면 사진 (2026-12-29, docs/허브.md 5d-3장): 앱이 올리고(Bearer 기기 토큰, account ActorGuard의 예외) 사람이 웹에서 본다
@Controller('api')
export class PageShotController {
  constructor(
    private readonly query: PageShotQuery,
    private readonly service: PageShotService,
  ) {}

  @HttpCode(201)
  @Post('hub/page-shots')
  upload(
    @CurrentActor() actor: Actor,
    @Query() query: unknown,
    @Req() req: HttpUpload,
  ): Promise<PageShotView> {
    return this.service.receive(actor, PageShotUploadInput.from(query), req);
  }

  @Get('page-shots')
  ofChat(@CurrentActor() actor: Actor, @Query('chat') chat: unknown): Promise<PageShotListView> {
    return this.query.ofChat(actor, PageShotIdInput.from(chat).id);
  }

  @Get('page-shots/:id/image')
  async image(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const { mime, stream } = await this.query.image(actor, PageShotIdInput.from(id).id);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', PageShotContent.CSP);
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    return new StreamableFile(stream, { type: mime, disposition: 'inline' });
  }
}
