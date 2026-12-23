import { Controller, Get, Param, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { HubFoldersInput } from './chat-folder.input';
import { ChatFolderQuery } from './chat-folder.query';
import type { ChatFolderListView } from './chat-folder.view';

// 작업 폴더 고르기 (L1): 대화의 폴더 칩이 그 컴퓨터에서 고를 수 있는 폴더를 읽는다. 관리자만 (Query 첫 줄)
@Controller('api/hubs')
export class ChatFolderController {
  constructor(private readonly query: ChatFolderQuery) {}

  @Get(':id/folders')
  folders(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<ChatFolderListView> {
    return this.query.list(actor, HubFoldersInput.from(id, query));
  }
}
