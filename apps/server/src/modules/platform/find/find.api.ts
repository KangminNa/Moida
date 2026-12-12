import { Controller, Get, Query } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { CurrentActor } from '../http/current-actor';
import { FindInput } from './find.input';
import { FindQuery } from './find.query';
import type { FindView } from './find.view';

// 찾기 (2026-12-12). 주인만 (Query 첫 줄에서 확인)
@Controller('api/find')
export class FindController {
  constructor(private readonly finder: FindQuery) {}

  @Get()
  find(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<FindView> {
    return this.finder.find(actor, FindInput.from(query));
  }
}
