import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import {
  CodeChangesInput,
  CodeDiscardInput,
  CodeFileInput,
  CodeSaveInput,
  CodeTreeInput,
} from './code.input';
import { CodeQuery } from './code.query';
import { CodeService } from './code.service';
import type {
  CodeChangesView,
  CodeFileView,
  CodePairView,
  CodeShipView,
  CodeTreeView,
} from './code.view';
import { CodeCommitInput, CodeShipInput } from './code-ship.input';

// 코드 화면 (O3 2026-12-22, docs/허브.md 5o): 그 컴퓨터의 폴더에서 바뀐 것 · 파일을 보고 고친다. 관리자만.
// dir은 파일 쓰기를 준 폴더(원본)나 그 저장소의 사본, path는 dir에서의 상대 경로
@Controller('api/hubs')
export class CodeController {
  constructor(
    private readonly query: CodeQuery,
    private readonly service: CodeService,
  ) {}

  @Get(':id/changes')
  changes(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<CodeChangesView> {
    return this.query.changes(actor, CodeChangesInput.from(id, query));
  }

  @Get(':id/changes/file')
  pair(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<CodePairView> {
    return this.query.pair(actor, CodeFileInput.from(id, query));
  }

  @Post(':id/changes/discard')
  @HttpCode(200)
  discard(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<CodeChangesView> {
    return this.service.discard(actor, CodeDiscardInput.from(id, body));
  }

  @Get(':id/tree')
  tree(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<CodeTreeView> {
    return this.query.tree(actor, CodeTreeInput.from(id, query));
  }

  @Get(':id/file')
  file(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<CodeFileView> {
    return this.query.file(actor, CodeFileInput.from(id, query));
  }

  @Put(':id/file')
  save(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<CodeFileView> {
    return this.service.save(actor, CodeSaveInput.from(id, body));
  }

  @Get(':id/ship')
  ship(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<CodeShipView> {
    return this.query.ship(actor, CodeShipInput.from(id, query));
  }

  @Post(':id/commit')
  @HttpCode(200)
  commit(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<CodeShipView> {
    return this.service.commit(actor, CodeCommitInput.from(id, body));
  }

  @Post(':id/push')
  @HttpCode(200)
  push(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<CodeShipView> {
    return this.service.push(actor, CodeShipInput.from(id, body));
  }
}
