import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { CommandFindInput, CommandStateInput } from './command.input';
import { CommandQuery } from './command.query';
import { CommandService } from './command.service';
import type {
  CommandBookView,
  CommandQueueView,
  CommandRevisionsView,
  CommandView,
} from './command.view';

// 컴퓨터 › 명령 (T8d 2026-12-18, docs/허브.md 5e장): 명령 책 · 판 · 정리 큐 보기, 끄기 · 판 고르기. 관리자만
@Controller('api/hub-commands')
export class CommandController {
  constructor(
    private readonly query: CommandQuery,
    private readonly service: CommandService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<CommandBookView> {
    return this.query.book(actor, CommandFindInput.fromTool(query));
  }

  @Get('queue')
  queue(@CurrentActor() actor: Actor): Promise<CommandQueueView> {
    return this.query.queue(actor);
  }

  @Get(':name/revisions')
  revisions(
    @CurrentActor() actor: Actor,
    @Param('name') name: string,
  ): Promise<CommandRevisionsView> {
    return this.query.revisions(actor, CommandStateInput.from(name, {}).name);
  }

  @Post(':name/state')
  @HttpCode(200)
  state(
    @CurrentActor() actor: Actor,
    @Param('name') name: string,
    @Body() body: unknown,
  ): Promise<CommandView> {
    return this.service.setState(actor, CommandStateInput.from(name, body));
  }
}
