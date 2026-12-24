import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Conflict, type VersionInput } from '../../platform';
import { TaskRepository } from '../task/task.repository';
import type { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import { ChatPause } from './chat-pause';
import { ChatPauseRepository } from './chat-pause.repository';
import { ChatUpdates } from './chat-update.policy';

// 대화 멈추기 · 이어서 하기 (2026-12-09, 사용자 "작업을 중간에 멈출 수 있게", 관리자만).
// 멈추면 임대를 쥐고 도는 일은 waiting paused가 되고(러너는 다음 보고에서 끄고 제출하지 않는다), 나머지 일은 그대로 두되
// 빌려주지 않는다 (ChatPauseRepository.heldTaskIds). 이으면 paused였던 일이 대기열로 돌아간다.
// 요청 시간은 멈춘 동안에도 흐른다: 넘으면 서버가 지금처럼 끝내고 구간은 stopped로 닫힌다 (ChatWithdraw)
// 잠그는 순서는 대화 → 멈춤 구간 → 작업
@Injectable()
export class ChatPauseService extends BaseService {
  static readonly PAUSED_LINE = '멈췄어요. 이어서 하기를 누르면 그 자리부터 계속해요';
  static readonly RESUMED_LINE = '이어서 해요';

  async pause(actor: Actor, req: VersionInput): Promise<Chat> {
    actor.assertPerson();
    const spaceId = actor.requireSpace();
    const now = new Date();
    return this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await chats.lock(spaceId, req.id);
      actor.assertOwns(chat.ownerId);
      chat.assertVersion(req.version);
      const pauses = new ChatPauseRepository(tx);
      if (await pauses.lockOpen(spaceId, chat.id)) return chat;
      const tasks = new TaskRepository(tx);
      const open = await tasks.lockOpenInChat(spaceId, chat.id);
      if (open.length === 0) throw new Conflict('일하는 중인 대화가 아니에요');
      const pause = ChatPause.open(spaceId, chat.id, now);
      for (const task of open) {
        task.hold(now);
        await tasks.save(task);
        pause.letGo(task.id);
      }
      await pauses.save(pause);
      chat.note(ChatUpdates.REVIEW, ChatPauseService.PAUSED_LINE, null, chat.partnerId, now);
      await chats.save(chat);
      return chat;
    });
  }

  async resume(actor: Actor, req: VersionInput): Promise<Chat> {
    actor.assertPerson();
    const spaceId = actor.requireSpace();
    const now = new Date();
    return this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await chats.lock(spaceId, req.id);
      actor.assertOwns(chat.ownerId);
      chat.assertVersion(req.version);
      const pause = await new ChatPauseRepository(tx).lockOpen(spaceId, chat.id);
      if (!pause) throw new Conflict('멈춘 대화가 아니에요 (요청 시간이 지나 끝났을 수 있어요)');
      const tasks = new TaskRepository(tx);
      for (const task of await tasks.lockOpenInChat(spaceId, chat.id, 'paused')) {
        task.reopen('paused');
        await tasks.save(task);
      }
      pause.end('resumed', now);
      await new ChatPauseRepository(tx).save(pause);
      chat.note(ChatUpdates.REVIEW, ChatPauseService.RESUMED_LINE, null, chat.partnerId, now);
      await chats.save(chat);
      return chat;
    });
  }
}
