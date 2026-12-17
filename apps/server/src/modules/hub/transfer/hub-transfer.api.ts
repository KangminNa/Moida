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
import { TransferIdInput, TransferUploadInput } from './hub-transfer.input';
import { HubTransferQuery, TransferContent } from './hub-transfer.query';
import { HubTransferService } from './hub-transfer.service';
import type { HubTransferView } from './hub-transfer.view';

// 허브 앱의 파일 옮기기 (H3b 2026-12-17, docs/허브.md 8i장). 허브 앱(Bearer 기기 토큰, 허브 프로필)만.
// 파일 내용은 웹소켓(한 메시지 256KB)이 아니라 이 HTTP 길로 흘린다. 올리기 본문은 파일 그대로(application/octet-stream).
// Bearer 기기 토큰은 REST에서 요청자가 되지 않는데, 이 경로만 예외다 (account ActorGuard, 작업 토큰은 여전히 아님)
@Controller('api/hub/transfers')
export class HubTransferController {
  constructor(
    private readonly query: HubTransferQuery,
    private readonly service: HubTransferService,
  ) {}

  /** 올리기 (스크립트의 files.send): ?script=<도는 스크립트>&name=<파일 이름>, 머리글 x-sha256 */
  @HttpCode(201)
  @Post()
  upload(
    @CurrentActor() actor: Actor,
    @Query() query: unknown,
    @Req() req: HttpUpload,
  ): Promise<HubTransferView> {
    return this.service.receive(actor, TransferUploadInput.from(query, req.headers), req);
  }

  /** 받기 (스크립트의 files.receive): 이 허브로 내려보낸 것만. 머리글 x-sha256으로 맞춰 본다 */
  @Get(':id')
  async content(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const content = await this.query.content(actor, TransferIdInput.from(id));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', TransferContent.CSP);
    res.setHeader('X-Sha256', content.hash);
    return new StreamableFile(content.stream, {
      type: content.mime,
      disposition: 'attachment',
      length: content.size,
    });
  }
}
