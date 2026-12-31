import { Injectable } from '@nestjs/common';
import { Actor, AgentActor, BaseService, Conflict, Database, Forbidden } from '../../platform';
import { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import type { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import { ChatFolderQuery } from './chat-folder.query';
import { ChatPlace } from './chat-place.policy';
import { ChatRequest } from './chat-request.policy';
import type { WorkFolderInput } from './work-folder.input';
import { WorkFolderView } from './work-folder.view';

// 화면과 코드를 한 작업에서 (docs/허브.md 5d-11장): 화면에서 시작한 회차가 코드를 고쳐야 하면 Moda가 폴더를 골라 같은 회차를
// 그 폴더에서 잇는다. 지금 실행은 여기서 끝나고(일은 대기열로) 같은 러너가 CLI 세션을 이어 폴더에서 다시 시작한다.
// 저장소면 사본이 준비된 뒤에 빌려 간다. 잠그는 순서는 대화 → 작업
@Injectable()
export class WorkFolderService extends BaseService {
  constructor(
    db: Database,
    private readonly folders: ChatFolderQuery,
  ) {
    super(db);
  }

  async enter(actor: Actor, req: WorkFolderInput): Promise<WorkFolderView> {
    const { spaceId, id: agentId, taskId } = AgentActor.require(actor);
    const { chatId, hubId } = await this.turnOf(spaceId, taskId);
    // 앱에 묻기 전에 먼저 본다. 묻는 사이 바뀐 것은 잠근 뒤에 다시 본다
    WorkFolderService.assertOpen(
      await new ChatRepository(this.db.sql).load(spaceId, chatId),
      hubId,
    );
    if (req.folder === null) return this.folders.choices(actor, hubId);
    const now = new Date();
    const place = await this.folders.enterable(actor, hubId, req.folder, req.direct, now);
    return this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await chats.lock(spaceId, chatId);
      const tasks = new TaskRepository(tx);
      const task = await tasks.lock(spaceId, taskId);
      if (task.agentId !== agentId) throw WorkFolderService.notTurn();
      WorkFolderService.assertOpen(chat, hubId);
      chat.aimAt(undefined, place.workDir, now, place.copy);
      // 이 실행의 몫은 여기까지: 러너는 다음 보고에서 알고 AI를 끄며, 다시 빌린 실행이 같은 CLI 세션을 폴더에서 잇는다
      task.waitFor(now, 'paused');
      task.reopen('paused');
      task.declare((payload) => ChatPlace.enter(payload, chat.place, req.found ?? ''));
      task.log(Task.LOG_READ, `${place.workDir}에서 이어서 해요`, 0, now);
      await tasks.save(task);
      await chats.save(chat);
      return WorkFolderView.moved(place.workDir, chat.place.copy?.branch ?? null);
    });
  }

  /** 컴퓨터의 앱에서 도는 대화 회차인가. 나눈 일 · 덧붙인 말의 답 · 서버에서 도는 회차는 옮기지 못한다 */
  private async turnOf(
    spaceId: string,
    taskId: string,
  ): Promise<{ chatId: string; hubId: string }> {
    const [row] = await this.db.sql<{ request_id: string | null; runs_on: string | null }[]>`
      SELECT request_id, runs_on FROM task.tasks WHERE id = ${taskId} AND space_id = ${spaceId}`;
    const turn = ChatRequest.parse(row?.request_id ?? null);
    if (!turn || !row?.runs_on) throw WorkFolderService.notTurn();
    return { chatId: turn.chatId, hubId: row.runs_on };
  }

  /** 아직 폴더가 없고 이 컴퓨터에서 하는 대화인가 */
  private static assertOpen(chat: Chat, hubId: string): void {
    const { workDir, targetHubId } = chat.view().toJSON();
    if (targetHubId !== hubId) throw new Conflict('일할 컴퓨터가 바뀐 대화예요').because('moved');
    if (workDir)
      throw new Conflict(
        `이 작업은 이미 ${workDir}에서 해요. 다른 폴더의 일은 새 작업으로 해야 해요`,
      ).because('folder_set');
  }

  private static notTurn(): Forbidden {
    return new Forbidden(
      Actor.AGENT,
      '컴퓨터의 Moida 앱에서 도는 대화의 회차에서만 폴더로 옮겨요',
    ).because('not_turn');
  }
}
