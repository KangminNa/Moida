import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import type { ArticleView } from '../query/search.view';
import { ReaderGuard } from '../reader/reader.guard';
import { ArticleIdInput, ListArticlesInput, ListWritesInput, WriteIdInput } from './article.input';
import { ArticleQuery } from './article.query';
import type { ArticleListView, WriteListView, WriteView } from './article.view';

// 글 (docs/검색.md 13b). 가입한 사람 · 관리자 (아니면 401 login_required)
//   GET api/articles?category=&cursor=  지난 글 20개씩
//   GET api/articles/:id                글 + 카드의 출처
@Controller('api/articles')
@UseGuards(ReaderGuard)
export class ArticleController {
  constructor(private readonly query: ArticleQuery) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<ArticleListView> {
    return this.query.list(actor, ListArticlesInput.from(raw));
  }

  @Get(':id')
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ArticleView> {
    return this.query.get(actor, ArticleIdInput.from(id));
  }
}

// 글 일 (docs/검색.md 13b)
//   GET api/search/writes?status=  관리자: 최근 100개와 까닭
//   GET api/search/writes/:id      가입한 사람 · 관리자: 상태 (화면이 2초마다)
@Controller('api/search/writes')
@UseGuards(ReaderGuard)
export class WriteController {
  constructor(private readonly query: ArticleQuery) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<WriteListView> {
    return this.query.writes(actor, ListWritesInput.from(raw));
  }

  @Get(':id')
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<WriteView> {
    return this.query.write(actor, WriteIdInput.of(id));
  }
}
