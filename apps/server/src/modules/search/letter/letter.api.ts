import { Controller, Get, HttpCode, Param, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { type Actor, CurrentActor, type HttpResponse } from '../../platform';
import { IssueIdInput, IssueListInput, LetterImageInput } from './letter.input';
import { LetterQuery } from './letter.query';
import { LetterService } from './letter.service';
import type { IssueDetailView, IssueListView, IssueView } from './letter.view';
import { LetterImageQuery } from './letter-image.query';

// 구독 메일 (콘솔 › 검색 › 구독 메일, docs/검색.md 13d). 관리자만
//   GET  api/search/letters?status=       → { items, lettersAuto, mailReady, subscribers }
//   GET  api/search/letters/:id           → 회차 + markdown (미리 보기)
//   POST api/search/letters/:id/send      → 보내기 (ready만, 아니면 422 not_ready)
//   POST api/search/letters/:id/skip      → 건너뛰기 (보내기 전만, 아니면 422 not_ready)
@Controller('api/search/letters')
export class LetterController {
  constructor(
    private readonly query: LetterQuery,
    private readonly service: LetterService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<IssueListView> {
    return this.query.list(actor, IssueListInput.from(raw));
  }

  @Get(':id')
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<IssueDetailView> {
    return this.query.get(actor, IssueIdInput.from(id));
  }

  @Post(':id/send')
  @HttpCode(200)
  send(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<IssueView> {
    return this.service.send(actor, IssueIdInput.from(id));
  }

  @Post(':id/skip')
  @HttpCode(200)
  skip(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<IssueView> {
    return this.service.skip(actor, IssueIdInput.from(id));
  }
}

// 발행분 회차의 그림 (작업장 W4c, docs/작업장.md 15.3, 로그인 없이: t = 회차 id · 장 + 서명)
//   GET api/letter-images/:token → image/png, 틀린 t · 없는 장은 404
@Controller('api/letter-images')
export class LetterImageController {
  constructor(private readonly query: LetterImageQuery) {}

  @Get(':token')
  async image(
    @Param('token') token: string,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const image = await this.query.open(LetterImageInput.from(token));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return new StreamableFile(image.stream, {
      type: 'image/png',
      disposition: 'inline',
      length: image.size,
    });
  }
}
