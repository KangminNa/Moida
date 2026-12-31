import type { Sql } from '../../platform';
import { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { type TaskRef, TaskRefs } from '../task/task-refs.policy';
import type { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import type { ChatTurnRow } from './chat-history.policy';
import { ChatRequest } from './chat-request.policy';
import { ChatUpdates } from './chat-update.policy';

/** 일하는 중에 보낸 말 하나. nth는 그 회차의 몇 번째 말인가 */
export interface SayRow {
  id: string;
  n: number;
  nth: number;
  text: string;
  device: string | null;
  hear: 'now' | 'start';
  /** 함께 붙인 사진 (TaskRef 줄). 없으면 null */
  refs: readonly TaskRef[] | null;
}

/**
 * 일하는 중에 보낸 말이 도는 AI에게 닿기까지 (2026-12-29, docs/허브.md 5g-2장). 부르는 쪽의 트랜잭션에서 쓴다.
 *   보냄   소식 appended (data.hear). 도는 실행이 들을 수 있으면 now, 아직 시작하지 않았으면 start (ChatTalk)
 *   전달   report_progress의 답에 읽지 않은 말을 모두 싣는다. 러너는 n으로 한 번만 AI에게 준다
 *          빌릴 때까지의 말은 지시문에 함께 실린다 (next_jobs의 chat_updates.appended)
 *   읽음   러너가 다음 보고의 heard로 알린다 → 소식 heard (read)
 *   남음   읽기 전에 그 일이 끝났거나 하위 작업 · 승인을 기다리면 따로 답하는 작업이 맡는다 → 소식 heard (left)
 * 듣지 못하는 실행(옛 러너, Codex)의 말은 지시문에 실렸거나 이미 따로 답하는 작업이 있어 볼 것이 없다
 */
export class ChatSays {
  private readonly chats: ChatRepository;

  constructor(private readonly tx: Sql) {
    this.chats = new ChatRepository(tx);
  }

  /** 이 회차에 지금 말하면 누가 듣는가: now 도는 AI · start 시작할 때 · null 아무도 (따로 답한다) */
  async hearing(turn: ChatTurnRow): Promise<'now' | 'start' | null> {
    if (turn.status === Task.QUEUED) return 'start';
    if (turn.status !== Task.RUNNING) return null;
    return (await this.chats.runHears(turn.id)) ? 'now' : null;
  }

  /** 작업을 잠그기 전에 그 대화를 쥔다: 말하기도 대화 → 작업 차례로 잠가서, 거꾸로 잠그면 서로 기다린다 */
  static async hold(tx: Sql, taskId: string): Promise<ChatSays> {
    const says = new ChatSays(tx);
    await says.chats.holdFor(taskId);
    return says;
  }

  /**
   * 진행 보고: 읽은 말을 적고 아직 읽지 않은 말을 준다.
   * photos: 그 러너가 도중에 온 사진을 받는가. 아니면 사진이 붙은 말은 따로 답하는 작업이 맡는다 (글만 읽고 사진을 놓치지 않게)
   */
  async reported(
    task: Task,
    { heard, photos }: { heard: readonly number[]; photos: boolean },
    now: Date,
  ): Promise<readonly SayRow[]> {
    if (ChatSays.turnOf(task) === null) return [];
    const waiting = await this.chats.unheard(task.id);
    const read = waiting.filter((s) => heard.includes(s.n));
    await this.mark(task, 'read', read, now);
    const left = waiting.filter((s) => !heard.includes(s.n));
    if (task.status === Task.RUNNING) {
      const blind = (s: SayRow) => !photos && s.hear === 'now' && s.refs !== null;
      await this.leave(task, left.filter(blind), now);
      return left.filter((s) => !blind(s));
    }
    if (task.status === Task.WAITING) await this.leave(task, left, now);
    return [];
  }

  /** 끝난 뒤 (task.task.changed): 읽지 못한 말은 버리지 않고 따로 답한다. 멈춘 일의 말은 새 회차가 기록으로 안다 */
  async ended(spaceId: string, taskId: string, now: Date): Promise<void> {
    const says = await this.chats.unheard(taskId);
    if (says.length === 0) return;
    const task = await new TaskRepository(this.tx).load(spaceId, taskId);
    if (task.status === Task.DONE || task.status === Task.FAILED) await this.leave(task, says, now);
  }

  /** 따로 답하는 작업에 넘긴다 */
  private async leave(task: Task, says: readonly SayRow[], now: Date): Promise<void> {
    const at = ChatSays.turnOf(task);
    if (says.length === 0 || at === null) return;
    const chat = await this.mark(task, 'left', says, now);
    if (!chat) return;
    const turns = await this.chats.previousTurns(chat, chat.spaceId);
    const tasks = new TaskRepository(this.tx);
    for (const { nth, n, text, device, refs } of says) {
      const from = { requestId: `say:${n}`, deviceId: device, refs: TaskRefs.of({ refs }) };
      const said = { ...at, nth, text, ...from, late: task.ended };
      // 이 말과 그 뒤의 말은 기록에 싣지 않는다 (이 작업의 지시가 이 말이다)
      const before = turns.map((t) =>
        t.id === task.id ? { ...t, said: t.said?.slice(0, nth - 1) } : t,
      );
      await tasks.insertOnce(chat.reply(task.agentId, said, before, now));
    }
  }

  /** 소식 heard 한 줄. 지운 대화면 null */
  private async mark(
    task: Task,
    hear: 'read' | 'left',
    says: readonly SayRow[],
    now: Date,
  ): Promise<Chat | null> {
    const at = ChatSays.turnOf(task);
    if (says.length === 0 || at === null) return null;
    const chat = await this.chats.findById(task.spaceId, at.chatId);
    if (!chat) return null;
    const text = hear === 'read' ? '읽었어요' : '따로 답해요';
    const data = { hear, says: says.map((s) => s.n) };
    chat.note(ChatUpdates.HEARD, text, task.id, null, now, data);
    await this.chats.save(chat);
    return chat;
  }

  /** 대화의 회차 작업이면 그 대화와 회차. 따로 답하는 작업 · 검토 · 하위 작업이면 null */
  private static turnOf(task: Task): { chatId: string; turn: number } | null {
    return ChatRequest.parse(task.requestId);
  }
}
