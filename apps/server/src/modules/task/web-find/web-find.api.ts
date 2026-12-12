import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { CreateWebFindInput } from './web-find.input';
import { WebFindQuery } from './web-find.query';
import { WebFindService } from './web-find.service';
import type { WebFindListView, WebFindView } from './web-find.view';

// 찾기 (2026-12-12, 관리자만): 첫 화면의 검색창에서 Enter → 만들기, 결과 화면은 하나를 읽는다
@Controller('api/web-finds')
export class WebFindController {
  constructor(
    private readonly query: WebFindQuery,
    private readonly service: WebFindService,
  ) {}

  @Get()
  recent(@CurrentActor() actor: Actor): Promise<WebFindListView> {
    return this.query.recent(actor);
  }

  @Get(':id')
  one(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<WebFindView> {
    return this.query.one(actor, id);
  }

  @Post()
  create(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<WebFindView> {
    return this.service.create(actor, CreateWebFindInput.from(body));
  }
}
