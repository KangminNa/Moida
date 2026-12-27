import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  BaseService,
  Conflict,
  Database,
  Forbidden,
  HubDevices,
  NotFound,
  type Sql,
} from '../../platform';
import { AgentEdit } from '../agent/agent-edit';
import { Chat } from '../chat/chat';
import { ChatRepository } from '../chat/chat.repository';
import { ChatFolderQuery } from '../chat/chat-folder.query';
import { ChatPlace } from '../chat/chat-place.policy';
import { SkillQuery } from '../skill/skill.query';
import { TaskRepository } from '../task/task.repository';
import { TodoCard } from './todo-card';
import type { ActTodoInput, OfferTodosInput, StartTodoInput } from './todo-card.input';
import { TodoCardRepository } from './todo-card.repository';
import { TodosOfferedView } from './todo-card.view';
import { TodoStart } from './todo-start.policy';

// 할 일 카드 쓰기 (2026-12-27, docs/허브.md 8q장). Moda의 회차는 만들고 덧붙이기만(offer),
// 시작(start) · 안 함 · 끝냄(act)은 카드가 나온 대화의 주인만. 웹에서 누르거나, 그 사람이 연결한 그 컴퓨터의 Moida 앱에서 누른다 (3b)
@Injectable()
export class TodoCardService extends BaseService {
  constructor(
    db: Database,
    private readonly folders: ChatFolderQuery,
    private readonly skills: SkillQuery,
    private readonly hubDevices: HubDevices,
  ) {
    super(db);
  }

  /** 도구를 다시 불러도 한 회차에 같은 제목의 카드는 한 장이다 */
  async offer(actor: Actor, req: OfferTodosInput): Promise<TodosOfferedView> {
    const { spaceId, id: agentId, taskId } = AgentActor.require(actor);
    const now = new Date();
    return this.transaction(async (tx) => {
      const task = await new TaskRepository(tx).lockById(taskId);
      const chats = new ChatRepository(tx);
      const place = await chats.placeOf(taskId);
      if (task?.spaceId !== spaceId || task.agentId !== agentId || place?.root_id !== taskId)
        throw new Forbidden(Actor.AGENT, '대화 회차만 할 일 카드를 만들어요');
      if (!task.open) throw new Conflict('끝난 회차예요');
      const chat = (await chats.load(spaceId, place.chat_id)).view().toJSON();
      const from = {
        space_id: spaceId,
        chat_id: chat.id,
        task_id: taskId,
        hub_id: chat.targetHubId,
        folder: chat.workDir,
      };
      const cards = new TodoCardRepository(tx);
      const made = await cards.ofTask(taskId);
      const told: { id: string; title: string; added: boolean }[] = [];
      for (const { addTo, ...text } of req.cards) {
        if (addTo !== null) {
          const card = await cards.lock(spaceId, addTo);
          if (card.chatId !== chat.id) throw new NotFound('할 일 카드');
          card.add(taskId, text, now);
          await cards.save(card);
          told.push({ id: card.id, title: card.title, added: true });
          continue;
        }
        let card = made.find((c) => c.title === TodoCard.line(text.title));
        if (!card) {
          card = TodoCard.open(from, text, now);
          await cards.save(card);
          made.push(card);
        }
        told.push({ id: card.id, title: card.title, added: false });
      }
      return new TodosOfferedView(told);
    });
  }

  /**
   * 카드의 일만 하는 새 대화를 연다. 두 번 눌러도 하나: 이미 시작했으면 그대로 돌려준다.
   * 카드의 글은 남의 쪽지에서 나왔으므로 관리자의 말로 치지 않는다 (payload.chat.pull = todo)
   */
  async start(actor: Actor, req: StartTodoInput): Promise<TodoCard> {
    const app = await this.presser(actor);
    const spaceId = actor.requireSpace();
    const now = new Date();
    const seen = await this.transaction((tx) => TodoCardService.mine(tx, actor, app, req.id));
    if (seen.running) return seen.card;
    const { hubId } = seen.card;
    const workDir = req.folder ?? seen.card.folder;
    const place =
      app === null
        ? await this.folders.placeFor(
            actor,
            hubId,
            { workDir, copy: req.copy ? ChatPlace.HERE : null, rivals: [] },
            now,
          )
        : await this.folders.askedPlace(actor, hubId, { workDir, copy: req.copy }, now);
    const prompts = await this.skills.prompts(actor, spaceId);
    return this.transaction(async (tx) => {
      const { card, running, projectId } = await TodoCardService.mine(tx, actor, app, req.id);
      if (running) return card;
      card.assertVersion(req.version);
      const message = TodoStart.message(prompts, card.content);
      const chat = Chat.open(spaceId, `todo:${card.id}:${card.version}`, message, now, {
        project_id: projectId,
        target_hub_id: hubId,
        owner_id: actor.ownerId,
      });
      chat.aimAt(undefined, place.workDir, now, place.copy);
      const lead = await new AgentEdit(tx, spaceId).lead(now);
      const turn = chat.assign(lead, now, { pull: 'todo', note: card.title });
      await new ChatRepository(tx).save(chat);
      await new TaskRepository(tx).insertOnce(turn);
      card.start(chat.id, place.workDir, now);
      await new TodoCardRepository(tx).save(card);
      return card;
    });
  }

  async act(actor: Actor, req: ActTodoInput): Promise<TodoCard> {
    const app = await this.presser(actor);
    return this.transaction(async (tx) => {
      const { card, running } = await TodoCardService.mine(tx, actor, app, req.id);
      card.assertVersion(req.version);
      card.act(req.action, running, new Date());
      await new TodoCardRepository(tx).save(card);
      return card;
    });
  }

  /**
   * 누르는 쪽: 로그인한 사람이면 null, Moida 앱이면 그 컴퓨터의 id. 앱의 로그인은 AI에게 주지 않으므로
   * (Moda는 작업 토큰, 연결한 도구는 다른 기기) 앱에서 온 것은 그 화면에서 사람이 누른 것이다
   */
  private async presser(actor: Actor): Promise<string | null> {
    if (!HubDevices.isApp(actor)) {
      actor.assertPerson();
      return null;
    }
    const hubId = await this.hubDevices.hubOf(actor);
    if (hubId === null) throw new Conflict('아직 연결되지 않은 컴퓨터예요').because('offline');
    return hubId;
  }

  /**
   * 자기 대화의 카드를 잠근다. 앱은 그 컴퓨터에서 할 카드만 (다른 카드는 있는지도 알리지 않는다).
   * running: 시작한 대화가 휴지통에 있지 않다
   */
  private static async mine(tx: Sql, actor: Actor, app: string | null, id: string) {
    const spaceId = actor.requireSpace();
    const cards = new TodoCardRepository(tx);
    const card = await cards.lock(spaceId, id);
    const from = await new ChatRepository(tx).load(spaceId, card.chatId);
    if (app === null) actor.assertOwns(from.ownerId);
    else if (card.hubId !== app || from.ownerId !== actor.ownerId) throw new NotFound('할 일 카드');
    return { card, running: await cards.running(card), projectId: from.projectId };
  }
}
