import { Injectable } from '@nestjs/common';
import { BaseService, Database, HubFolders } from '../../platform';
import { TaskRepository } from '../task/task.repository';
import { ChatRepository } from './chat.repository';

// 사본이 준비되거나 사라졌을 때의 대화 (O2 2026-12-22, docs/허브.md 5n, 이벤트 hub.workspace.changed).
// 이벤트의 순서가 바뀔 수 있어 지금 경로를 hub에 다시 묻는다 (platform HubFolders). 두 번 불려도 같다
@Injectable()
export class ChatCopyService extends BaseService {
  constructor(
    db: Database,
    private readonly folders: HubFolders,
  ) {
    super(db);
  }

  async follow(spaceId: string, chatId: string, workspaceId: string): Promise<void> {
    const path = await this.folders.copyPath(spaceId, workspaceId);
    await this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await chats.lock(spaceId, chatId);
      if (!chat.workAt(workspaceId, path, new Date())) return;
      await chats.save(chat);
      const tasks = new TaskRepository(tx);
      for (const task of await tasks.lockOpenInChat(spaceId, chat.id))
        if (task.runOn(undefined, chat.place)) await tasks.save(task);
    });
  }
}
