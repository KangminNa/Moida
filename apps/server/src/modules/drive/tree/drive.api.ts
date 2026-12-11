import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor, VersionInput } from '../../platform';
import { CreateFolderInput, DriveListInput, EditPlaceInput } from './drive.input';
import { DriveQuery } from './drive.query';
import type { DriveFolderView, DriveListView, DriveTrashView, DriveTreeView } from './drive.view';
import { DriveFolderService } from './drive-folder.service';

// 파일 D1 (2026-12-11, 관리자만): 폴더 안 보기 · 나무 · 휴지통과 폴더 쓰기. Input → Service·Query 메서드 하나 → View
@Controller('api/drive')
export class DriveController {
  constructor(
    private readonly query: DriveQuery,
    private readonly folders: DriveFolderService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<DriveListView> {
    return this.query.list(actor, DriveListInput.from(query));
  }

  @Get('folders')
  tree(@CurrentActor() actor: Actor): Promise<DriveTreeView> {
    return this.query.tree(actor);
  }

  @Get('trash')
  trash(@CurrentActor() actor: Actor): Promise<DriveTrashView> {
    return this.query.trash(actor);
  }

  @Post('folders')
  create(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<DriveFolderView> {
    return this.folders.create(actor, CreateFolderInput.from(body));
  }

  @Patch('folders/:id')
  edit(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<DriveFolderView> {
    return this.folders.edit(actor, EditPlaceInput.folder(id, body));
  }

  @HttpCode(200)
  @Post('folders/:id/trash')
  trashFolder(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<DriveFolderView> {
    return this.folders.trash(actor, VersionInput.from(id, body));
  }

  @HttpCode(200)
  @Post('folders/:id/restore')
  restoreFolder(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<DriveFolderView> {
    return this.folders.untrash(actor, VersionInput.from(id, body));
  }
}
