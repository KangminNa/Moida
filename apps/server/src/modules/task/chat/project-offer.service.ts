import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  BaseService,
  Conflict,
  Forbidden,
  type VersionInput,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { OutputRepository } from '../output/output.repository';
import { ProjectStart } from '../project/project-start';
import { TaskRepository } from '../task/task.repository';
import type { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import { ProjectOfferedView } from './chat-update.view';
import type { ProjectOfferInput } from './project-offer.input';
import { TurnProjectOffer, type TurnProjectOfferRow } from './turn-project-offer.policy';

// 대화를 프로젝트로 열기 (2026-12-09, 콘솔 첫 화면 개편). 대화는 프로젝트 없이 시작하고, 관리자가 "프로젝트로 열기"를
// 누를 때(open) 그 대화의 이름으로 일반 프로젝트 하나를 열어 묶는다. 대표는 MCP project_offer(offer)로 열지 묻기만 한다.
// 잠그는 순서는 offer가 작업 → (대화는 쓰기만), open은 대화 하나
@Injectable()
export class ProjectOfferService extends BaseService {
  async offer(actor: Actor, req: ProjectOfferInput): Promise<ProjectOfferedView> {
    const { spaceId, id: agentId, taskId } = AgentActor.require(actor);
    const row: TurnProjectOfferRow = { summary: req.summary, lanes: [...req.lanes] };
    const now = new Date();
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const task = await tasks.lockById(taskId);
      const lead = await new AgentRepository(tx).findLead(spaceId);
      if (task?.spaceId !== spaceId || task.agentId !== agentId || lead?.id !== agentId)
        throw new Forbidden(Actor.AGENT, '대화 회차를 맡은 대표만 프로젝트를 제안해요');
      if (!task.open) throw new Conflict('끝난 회차예요');
      const chats = new ChatRepository(tx);
      const place = await chats.placeOf(taskId);
      if (!place) throw new Forbidden(Actor.AGENT, '대화 회차를 맡은 대표만 프로젝트를 제안해요');
      const chat = await chats.load(spaceId, place.chat_id);
      if (chat.projectId !== null) throw new Conflict('이미 프로젝트가 있는 대화예요');
      task.declare((p) => TurnProjectOffer.declare(p, row));
      await tasks.save(task);
      chat.note('question', TurnProjectOffer.news(row), taskId, agentId, now);
      await chats.save(chat);
      return new ProjectOfferedView(row.lanes.length);
    });
  }

  /** 관리자가 대화를 프로젝트로 연다. 이미 열었으면 그대로 돌려준다 (두 번 눌러도 프로젝트는 하나) */
  async open(actor: Actor, req: VersionInput): Promise<Chat> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await chats.lock(spaceId, req.id);
      actor.assertOwns(chat.ownerId);
      chat.assertSender(null);
      if (chat.projectId !== null) return chat;
      chat.assertVersion(req.version);
      const now = new Date();
      const { title } = chat.view().toJSON();
      const projectId = await new ProjectStart(tx).open(spaceId, title, now);
      chat.linkProject(projectId, now);
      await chats.save(chat);
      // 이미 낸 결과물도 프로젝트 폴더로 (F2): 알리기만 하고 줄은 바꾸지 않는다
      const outputs = new OutputRepository(tx);
      for (const output of await outputs.allInChat(spaceId, chat.id)) {
        output.fileTo(projectId, ProjectStart.nameOf(title));
        await outputs.save(output);
      }
      return chat;
    });
  }
}
