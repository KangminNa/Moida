import type { Sql } from '../../platform';
import { AgentEdit } from '../agent/agent-edit';
import { Chat } from '../chat/chat';
import { ChatRepository } from '../chat/chat.repository';
import { ChatHistory } from '../chat/chat-history.policy';
import type { PromptTemplates } from '../skill/prompt-templates';
import type { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { Schedule } from './schedule';
import { ScheduleRepository } from './schedule.repository';

/** 스케줄이 맡길 일 만들기. 부르는 쪽의 트랜잭션에서 (ScheduleService가 300줄을 넘지 않게 뗐다) */
export class ScheduleStart {
  constructor(private readonly tx: Sql) {}

  /**
   * 레시피 한 번: 어디로에 따라 작업 하나(task)나 대표의 대화 회차 하나(chat). 처음 도는 대화 레시피는 대화를 열고
   * 기억한다. 받을 것은 회차마다 싣는다 (O-3 · O-4: 대표가 바꾸지 못하고, 레시피를 고쳐도 같은 대화에 이어 쌓인다).
   * 만든 작업, 같은 차례의 일이 이미 있으면 null
   */
  async start(
    schedule: Schedule,
    slot: Date,
    prompts: PromptTemplates,
    now: Date,
  ): Promise<Task | null> {
    const instruction = prompts.fill('recipe', {
      instruction: schedule.taskInstruction,
      rules: schedule.rules.trim(),
    });
    const tasks = new TaskRepository(this.tx);
    if (schedule.destination !== Schedule.CHAT) {
      const task = schedule.wake(slot, instruction, now);
      return (await tasks.insertOnce(task)) ? task : null;
    }
    const { spaceId, hubId } = schedule;
    const lead = await new AgentEdit(this.tx, spaceId).lead(now);
    const chats = new ChatRepository(this.tx);
    const chatId = await chats.aimedAt(schedule.chatId, hubId);
    const requestId = schedule.requestIdFor(slot);
    if (chatId === null) {
      // 받을 것은 대화가 아니라 회차마다 싣는다 (O-4): 레시피의 받을 것이 바뀌어도 같은 대화에 이어 쌓인다
      const chat = Chat.open(spaceId, requestId, instruction, now, {
        ...schedule.place,
        kind: hubId === null ? null : 'desktop',
      });
      const turn = chat.assign(lead, now, { deliver: schedule.deliver });
      await chats.save(chat);
      schedule.bindChat(chat.id);
      await new ScheduleRepository(this.tx).save(schedule);
      return (await tasks.insertOnce(turn)) ? turn : null;
    }
    const chat = await chats.lock(spaceId, chatId);
    const previous = await chats.previousTurns(chat, spaceId);
    if (ChatHistory.sentAs(previous.at(-1), requestId)) return null;
    // 대화에 묶인 레시피(O-3)는 그 회차의 받을 것으로 레시피의 받을 것을 싣는다 (대표가 다른 값을 정하지 못한다)
    const turn = chat.send(lead, requestId, instruction, previous, now, {
      deliver: schedule.deliver,
    });
    await chats.save(chat);
    return (await tasks.insertOnce(turn)) ? turn : null;
  }
}
