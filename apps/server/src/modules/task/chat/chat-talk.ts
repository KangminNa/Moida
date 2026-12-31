import { Conflict, Idempotency, RuleViolation, type Sql } from '../../platform';
import type { Agent } from '../agent/agent';
import { AgentRepository } from '../agent/agent.repository';
import { AgentEdit } from '../agent/agent-edit';
import { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { TaskRefs } from '../task/task-refs.policy';
import { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import { ChatHistory } from './chat-history.policy';
import { ChatRival } from './chat-rival.policy';
import type { ChatRivals } from './chat-rivals';
import { ChatSays } from './chat-says';
import { ChatUpdates } from './chat-update.policy';
import { ChatWithdraw } from './chat-withdraw';

/** 대화에 보내는 말 하나: 같은 requestId는 한 번만. redirect면 도는 회차를 멈추고 이 말로 지시를 바꾼다 (H4h) */
type Said = {
  requestId: string;
  message: string;
  refs: TaskRefs;
  redirect?: boolean;
  /** 후보 여럿에게 맡긴다 (O4b) */
  rivals?: ChatRivals | null;
};

/**
 * 대화에 말하기 한 번을 부르는 쪽의 트랜잭션에서 (AgentEdit과 같은 방식).
 * 관리자의 콘솔(ChatService.send), 기기의 ask_agent, 결과 카드의 수정 요청, 기능 패키지의 대화 입구(텔레그램, 2026-11-23)가
 * 같은 줄을 지난다: 새 대화면 대표가 맡아 첫 회차를 열고, 맡은 대화면 다음 회차나 끝나지 않은 회차에 이어서 한 말.
 */
export class ChatTalk {
  private static readonly APPEND = 'chat_append';
  /** 사진 밖의 참조는 새 회차에만 (덧붙인 말은 회차가 아니다) */
  private static readonly REFS_WAIT =
    '일하는 중에는 사진만 넣어요. 다른 파일 · 주소는 답이 온 뒤에 보내요';
  private static readonly RIVALS_WAIT = '일하는 중에는 여럿에게 맡기지 못해요. 답이 온 뒤에 보내요';
  private static readonly PICK_FIRST = '후보를 고른 뒤에 보내 주세요';
  /** 지시 바꾸기가 잇달아 몇 번까지 (맴도는 바꾸기를 막는다, H4h) */
  static readonly REDIRECT_RUN = 5;
  private static readonly REDIRECT_LOOP = '지시를 잇달아 5번 바꿨어요. 멈추고 새로 보내요';

  constructor(private readonly tx: Sql) {}

  /** 대표가 맡아 첫 회차를 연다 (새 대화 · O-2 전에 배정을 기다리던 대화) */
  async start(chat: Chat, lead: Agent, now: Date, rivals: ChatRivals | null = null): Promise<void> {
    const turn = chat.assign(lead, now);
    rivals?.hold(turn, now);
    await new ChatRepository(this.tx).save(chat);
    await new TaskRepository(this.tx).insertOnce(turn);
    await rivals?.open(this.tx, chat, now);
  }

  /** 새 대화를 열고 대표가 맡는다 */
  async open(chat: Chat, now: Date, rivals: ChatRivals | null = null): Promise<Chat> {
    await this.start(chat, await new AgentEdit(this.tx, chat.spaceId).lead(now), now, rivals);
    return chat;
  }

  /**
   * 대화의 상대 (대표). O-2 전에 배정을 기다리던 대화면 지금 대표가 맡아 맡기 전의 첫 메시지로 첫 회차를 열고,
   * 이번 말은 그 회차에 덧붙인 말이 된다 (talk). version: 관리자가 본 대화의 판 (맡으면 판이 오르니 먼저 본다)
   */
  async partnerOf(chat: Chat, now: Date, version?: number): Promise<Agent> {
    if (chat.agentId !== null) return new AgentRepository(this.tx).load(chat.spaceId, chat.agentId);
    if (version !== undefined) chat.assertVersion(version);
    const lead = await new AgentEdit(this.tx, chat.spaceId).lead(now);
    await this.start(chat, lead, now);
    return lead;
  }

  /**
   * 맡은 대화에 말한다: 앞 회차가 끝났으면 다음 회차, 아니면 그 회차에 이어서 한 말 (도는 AI가 바로 듣는다, ChatSays).
   * 같은 requestId는 한 번만 (회차는 회차의 requestId로, 덧붙인 말은 Idempotency로, 열쇠는 by).
   * version은 관리자가 본 대화의 판. 덧붙인 말이었으면 appended
   */
  async talk(
    by: string,
    chat: Chat,
    agent: Agent,
    { requestId, message, refs, redirect, rivals = null }: Said,
    now: Date,
    deviceId: string | null,
    version?: number,
  ): Promise<{ chat: Chat; appended: boolean }> {
    const chats = new ChatRepository(this.tx);
    await chats.holdTurn(chat);
    const previous = await chats.previousTurns(chat, chat.spaceId);
    if (ChatHistory.sentAs(previous.at(-1), requestId)) return { chat, appended: false };
    const once = new Idempotency(this.tx, by, requestId, ChatTalk.APPEND);
    if (await once.previous()) return { chat, appended: true };
    if (version !== undefined) chat.assertVersion(version);
    const current = previous.at(-1);
    const tasks = new TaskRepository(this.tx);
    if (current?.status === Task.WAITING && current.wait_reason === ChatRival.WAIT)
      throw new Conflict(ChatTalk.PICK_FIRST).because('pick_first');
    if (redirect && current && ChatHistory.waiting(current))
      return {
        chat: await this.redirect(chat, agent, { requestId, message, refs }, deviceId, now),
        appended: false,
      };
    if (current && ChatHistory.waiting(current)) {
      if (rivals) throw new RuleViolation(ChatTalk.RIVALS_WAIT);
      if (!refs.onlyPhotos) throw new RuleViolation(ChatTalk.REFS_WAIT);
      const appended = await chats.countUpdates(current.id, [ChatUpdates.APPENDED]);
      const text = message.trim();
      const hear = await new ChatSays(this.tx).hearing(current);
      const data = { ...(hear ? { hear, device: deviceId } : {}), ...refs.payload };
      const kept = hear || !refs.empty ? data : null;
      chat.append(agent, current.id, text, appended, kept, now);
      await chats.save(chat);
      // 도는 AI가 듣지 못하면 (하위 작업 · 승인을 기다림, 옛 러너, Codex) 따로 답한다
      const said = { turn: chat.turns, nth: appended + 1, text, requestId, deviceId, refs };
      if (!hear)
        await tasks.insertOnce(chat.reply(agent.id, { ...said, late: false }, previous, now));
      await once.remember({ chatId: chat.id });
      return { chat, appended: true };
    }
    const task = chat.send(agent, requestId, message, previous, now, { deviceId, refs });
    rivals?.hold(task, now);
    await chats.save(chat);
    await tasks.insertOnce(task);
    await rivals?.open(this.tx, chat, now);
    return { chat, appended: false };
  }

  /**
   * 도는 회차를 멈추고(관리자의 멈춤과 같은 거두기) 새 회차를 연다. 새 회차는 바꾼 회차를 안다 (payload.chat.redirect):
   * 러너가 "앞에서 한 일은 두고 바뀐 지시로 잇기"를 지시문에 넣는다. 잇달아 REDIRECT_RUN번까지
   */
  private async redirect(
    chat: Chat,
    agent: Agent,
    { requestId, message, refs }: Said,
    deviceId: string | null,
    now: Date,
  ): Promise<Chat> {
    const chats = new ChatRepository(this.tx);
    await new ChatWithdraw(this.tx).openWork(
      chat.spaceId,
      chat.id,
      { approvals: 'pending', card: true },
      now,
    );
    const previous = await chats.previousTurns(chat, chat.spaceId);
    if (ChatHistory.redirectRun(previous) >= ChatTalk.REDIRECT_RUN)
      throw new RuleViolation(ChatTalk.REDIRECT_LOOP);
    const current = previous.at(-1);
    const redirect = current
      ? {
          turn: ChatHistory.turnOf(current),
          before: ChatHistory.firstLine(current.instruction, ChatHistory.REDIRECT_BEFORE),
        }
      : undefined;
    const extra = { deviceId, redirect, refs };
    const task = chat.send(agent, requestId, message, previous, now, extra);
    await chats.save(chat);
    await new TaskRepository(this.tx).insertOnce(task);
    return chat;
  }
}
