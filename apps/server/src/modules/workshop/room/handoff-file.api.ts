import { Controller, Get, Req, Res, StreamableFile } from '@nestjs/common';
import type { HttpRequest, HttpResponse } from '../../platform';
import { ItemFile } from '../item/item.query';
import { HandoffFileQuery } from './handoff-file.query';
import { HandoffTicket } from './handoff-ticket';

// 넘겨받은 파일 받기 (K3b-1, docs/작업장.md 18.5). 로그인이 아니라 표가 허락이다
//   GET api/room-versions/download (머리글 x-moida-download-room: room_download_begin의 표)
//       표가 틀렸거나 끝났으면 403, 그 사이 넘김 · 파일이 없어졌으면 404
@Controller('api/room-versions')
export class HandoffFileController {
  constructor(private readonly query: HandoffFileQuery) {}

  @Get('download')
  async download(
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const token = req.headers[HandoffTicket.HEADER];
    const file = await this.query.download(typeof token === 'string' ? token : null);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', ItemFile.CSP);
    return new StreamableFile(file.stream, {
      type: file.mime,
      disposition: file.disposition,
      length: file.size,
    });
  }
}
