import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { type Actor, CurrentActor, type HttpResponse } from '../../platform';
import {
  CreateFileShareInput,
  EndFileShareInput,
  ListFileSharesInput,
  OpenFileShareInput,
} from './file-share.input';
import { FileShareQuery } from './file-share.query';
import { FileShareService } from './file-share.service';
import type { FileShareListView, FileShareView } from './file-share.view';

// 파일 공유 링크 API (2026-12-13). 목록 · 만들기 · 끄기는 관리자만, 링크로 열기는 누구나
@Controller('api/drive/shares')
export class FileShareController {
  constructor(
    private readonly query: FileShareQuery,
    private readonly service: FileShareService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<FileShareListView> {
    return this.query.list(actor, ListFileSharesInput.from(query).fileId);
  }

  @Post()
  create(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<FileShareView> {
    return this.service.create(actor, CreateFileShareInput.from(body));
  }

  @Post(':id/end')
  @HttpCode(200)
  end(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<FileShareView> {
    return this.service.end(actor, EndFileShareInput.from(id));
  }

  /**
   * 링크로 연 파일 (웹의 /share/f/<토큰>). 격리 머리글 + 어느 사이트의 틀에도 넣지 않고, 주소를 Referer로 넘기지 않고,
   * 검색에 올리지 않고, 끈 링크가 캐시로 남지 않게
   */
  @Get('open/:token')
  async open(
    @CurrentActor() actor: Actor,
    @Param('token') token: string,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const file = await this.query.open(actor, OpenFileShareInput.from(token).token);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', file.csp);
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(file.stream, {
      type: file.mime,
      disposition: file.disposition,
      length: file.size,
    });
  }
}
