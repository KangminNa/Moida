import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { IssueIdInput, IssueListInput } from './letter.input';
import { LetterQuery } from './letter.query';
import { LetterService } from './letter.service';
import type { IssueDetailView, IssueListView, IssueView } from './letter.view';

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
