import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { HubIdInput } from '../computer/hub.input';
import { RepoLookInput, WorkspaceIdInput } from './workspace.input';
import { WorkspaceQuery } from './workspace.query';
import { WorkspaceService } from './workspace.service';
import type { RepoView, WorkspaceListView, WorkspaceView } from './workspace.view';

// 작업 공간 (O2 2026-12-22, docs/허브.md 5n): 세션마다 저장소 사본과 브랜치. 관리자만.
// 만들기는 새 대화(POST /api/chats의 copy)가 한다
@Controller('api')
export class WorkspaceController {
  constructor(
    private readonly query: WorkspaceQuery,
    private readonly service: WorkspaceService,
  ) {}

  /** 고른 폴더가 git 저장소인지 · 브랜치들 · 커밋하지 않은 파일 수 */
  @Get('hubs/:id/repo')
  repo(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<RepoView> {
    return this.query.repo(actor, RepoLookInput.from(id, query));
  }

  /** 그 컴퓨터에 남은 사본들 */
  @Get('hubs/:id/workspaces')
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<WorkspaceListView> {
    return this.query.list(actor, HubIdInput.from(id).hubId);
  }

  @Get('workspaces/:id')
  one(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<WorkspaceView> {
    return this.query.one(actor, WorkspaceIdInput.from(id).id);
  }

  @Post('workspaces/:id/retry')
  @HttpCode(200)
  retry(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<WorkspaceView> {
    return this.service.retry(actor, WorkspaceIdInput.from(id));
  }

  @Post('workspaces/:id/remove')
  @HttpCode(200)
  remove(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<WorkspaceView> {
    return this.service.remove(actor, WorkspaceIdInput.from(id, body));
  }
}
