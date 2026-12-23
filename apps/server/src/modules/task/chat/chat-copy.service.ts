import { Injectable } from '@nestjs/common';
import { BaseService, Database, HubFolders } from '../../platform';
import { TaskRepository } from '../task/task.repository';
import { ChatRepository } from './chat.repository';
import { ChatRivals } from './chat-rivals';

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
      // 후보에게 맡긴 회차면 이제 후보마다 사본을 만든다 (O4b)
      await new ChatRivals(this.folders).open(tx, chat, new Date());
    });
  }

  /** 세션의 사본을 만들지 못했다: 후보에게 맡긴 회차는 갈라질 곳이 없어 실패로 끝낸다 (O4b) */
  async lose(spaceId: string, chatId: string, error: string | null): Promise<void> {
    await this.transaction(async (tx) => {
      const chat = await new ChatRepository(tx).lock(spaceId, chatId);
      await new ChatRivals(this.folders).lose(tx, chat, error, new Date());
    });
  }
}
