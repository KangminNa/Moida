import type { PushReply, Tool } from '@moida/transcript';
import type { ToolAnswer, ToolCall } from '../share/share-window';
import { HandoffBook, type HandoffEntry, type HandoffState } from './handoff-book';
import type { HandoffConsent } from './handoff-consent';
import { HandoffError, type HandoffPlace, type Where } from './handoff-place';
import { HandoffText, type UpdateLine } from './handoff-text';

export interface DeskParts {
  readonly on: (tool: Tool) => boolean;
  /** 모으지 않을 폴더인가 (O5a): 맡기면 그 일이 서버에 세션으로 남는다 */
  readonly skips: (cwd: string | null) => boolean;
  /** 이 컴퓨터가 멈춤인가 · 서버에 붙어 있나 */
  readonly live: () => { connected: boolean; paused: boolean };
  readonly place: Pick<HandoffPlace, 'of'>;
  readonly consent: Pick<HandoffConsent, 'ask'>;
  /** 앱의 기기 토큰으로 서버의 도구를 부른다 */
  readonly server: (tool: string, args: object) => Promise<PushReply>;
  readonly book: HandoffBook;
  /** 콘솔에서 그 세션을 여는 주소 */
  readonly link: (chatId: string) => string;
}

type Row = Record<string, unknown>;
/** 맡기는 중인 것 하나: 사람의 답을 기다리거나 막 끝났다 */
interface Pending {
  readonly tool: Tool;
  readonly title: string;
  readonly done: Promise<ToolAnswer>;
  settled: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 사람의 Claude Code · Codex가 Moda에게 맡기기의 앱 쪽 (A2, docs/허브.md 5v).
 *   moda_ask: 자리를 보고 → 사람에게 묻고 → 서버의 ask_agent로 세션을 연다. 이 앱이 연 세션에 잇는 말은 묻지 않는다
 *   moda_check: 이 앱을 거쳐 맡긴 세션의 지금 · 새 소식 (agent_updates)
 * 같은 request_id는 한 번만 맡긴다. 사람의 답이 늦으면 먼저 돌아가고 확인 창은 그대로 둔다
 * (Codex는 도구를 60초까지만 기다린다)
 */
export class HandoffDesk {
  static readonly WAIT_MS = 45_000;
  static readonly MESSAGE_MAX = 8_000;
  /** 한 번에 사람을 기다리는 수 */
  static readonly ASKING_MAX = 3;
  private static readonly KEEP = 50;
  private readonly asked = new Map<string, Pending>();

  constructor(
    private readonly parts: DeskParts,
    private readonly waitMs = HandoffDesk.WAIT_MS,
  ) {}

  async call(ask: ToolCall): Promise<ToolAnswer> {
    if (!this.parts.on(ask.tool))
      return HandoffText.no('이 도구에서 Moda에게 맡기기가 꺼져 있어요');
    try {
      if (ask.name === 'moda_ask') return await this.ask(ask);
      if (ask.name === 'moda_check') return HandoffText.yes(await this.check(ask));
      return HandoffText.no(`모르는 도구예요: ${ask.name}`);
    } catch (error) {
      return HandoffDesk.failed(error);
    }
  }

  /** 다음 말에 붙일 소식 (moida-done 훅). 없으면 빈 글. 한 번 알린 것은 다시 알리지 않는다 */
  async news(tool: Tool, cwd: string | null): Promise<string> {
    if (!this.parts.on(tool)) return '';
    const mine = this.parts.book.near(tool, cwd);
    if (mine.length === 0) return '';
    const states = await this.states();
    const fresh = mine.flatMap((entry) => {
      const now = states.find((s) => s.chat_id === entry.chatId);
      return now && HandoffBook.news(entry, now) ? [{ entry, now }] : [];
    });
    this.parts.book.tell(fresh.map((f) => f.now));
    return HandoffText.news(fresh);
  }

  clear(): void {
    this.asked.clear();
  }

  private async ask({ tool, args, cwd }: ToolCall): Promise<ToolAnswer> {
    const requestId = HandoffDesk.uuid(args.request_id, 'request_id');
    const message = HandoffDesk.text(args.message, 'message', HandoffDesk.MESSAGE_MAX);
    const goal = args.goal ? HandoffDesk.text(args.goal, 'goal', 500) : null;
    const { connected, paused } = this.parts.live();
    if (!connected) throw new HandoffError('Moida 앱이 서버에 연결되지 않았어요');
    if (args.task) return this.follow(requestId, HandoffDesk.uuid(args.task, 'task'), message);
    if (this.parts.skips(cwd))
      throw new HandoffError('모으지 않는 폴더라 맡길 수 없어요. 맡기면 서버에 세션으로 남아요');
    if (paused)
      throw new HandoffError('Moida 앱이 멈춤이에요. 사용자가 앱에서 다시 켜야 맡길 수 있어요');
    const where = HandoffDesk.where(args.where);
    let one = this.asked.get(requestId);
    if (!one) {
      const asking = [...this.asked.values()].filter((p) => !p.settled).length;
      if (asking >= HandoffDesk.ASKING_MAX)
        throw new HandoffError('확인을 기다리는 부탁이 이미 많아요. 먼저 앱에서 답해 주세요');
      one = this.open(requestId, tool, cwd, { message, goal, where });
    }
    const late = HandoffText.yes(HandoffText.waiting(requestId));
    return HandoffDesk.within(one.done, this.waitMs, late);
  }

  private open(
    requestId: string,
    tool: Tool,
    cwd: string | null,
    want: { message: string; goal: string | null; where: Where },
  ): Pending {
    const done = this.begin(requestId, tool, cwd, want).catch(HandoffDesk.failed);
    const one: Pending = { tool, title: HandoffText.short(want.message), done, settled: false };
    this.asked.set(requestId, one);
    for (const [key, old] of this.asked)
      if (this.asked.size > HandoffDesk.KEEP && old.settled) this.asked.delete(key);
    void done.then((answer) => {
      one.settled = true;
      // 실패한 부탁은 같은 request_id로 다시 해 볼 수 있다. 서버에 이미 열렸으면 서버가 처음 것을 준다
      if (answer.isError && this.asked.get(requestId) === one) this.asked.delete(requestId);
    });
    return one;
  }

  private async begin(
    requestId: string,
    tool: Tool,
    cwd: string | null,
    { message, goal, where }: { message: string; goal: string | null; where: Where },
  ): Promise<ToolAnswer> {
    const place = await this.parts.place.of(cwd, where);
    const shown = goal ? `${message}\n\n목표: ${goal}` : message;
    const said = await this.parts.consent.ask(tool, place, shown);
    if (said === 'no')
      return HandoffText.no(
        '사용자가 맡기지 않겠다고 했어요. 다시 맡기지 말고 어떻게 할지 물어 주세요',
      );
    if (said === 'timeout')
      return HandoffText.no('사용자가 앱의 확인 창에 답하지 않아 맡기지 않았어요');
    if (!this.parts.on(tool)) throw new HandoffError('그 사이 Moda에게 맡기기를 껐어요');
    const chat = await this.send('ask_agent', {
      request_id: requestId,
      message,
      ...(goal ? { goal } : {}),
      ...(place.folder ? { work_dir: place.folder, copy: where === 'copy' } : {}),
      from: tool,
    });
    const branch = (chat.copy as { branch?: string } | null)?.branch ?? null;
    const entry: HandoffEntry = {
      chatId: String(chat.id),
      tool,
      cwd,
      title: HandoffText.short(message),
      branch,
      at: new Date().toISOString(),
      told: null,
    };
    this.parts.book.add(entry);
    return HandoffText.yes(HandoffText.opened(entry, place, this.parts.link(entry.chatId)));
  }

  private async follow(requestId: string, task: string, message: string): Promise<ToolAnswer> {
    const entry = this.entry(task);
    await this.send('ask_agent', { request_id: requestId, message, chat_id: entry.chatId });
    return HandoffText.yes(HandoffText.followed(entry, this.parts.link(entry.chatId)));
  }

  private async check({ tool, args }: ToolCall): Promise<string> {
    if (!args.task) {
      const waiting = [...this.asked.values()].filter((p) => !p.settled && p.tool === tool);
      const mine = this.parts.book.list.filter((e) => e.tool === tool).slice(0, 10);
      const states = mine.length > 0 ? await this.states() : [];
      return HandoffText.list(
        waiting.map((p) => p.title),
        mine,
        states,
      );
    }
    const task = HandoffDesk.uuid(args.task, 'task');
    // 사람의 답을 기다리는 부탁은 request_id로 묻는다
    const asked = this.asked.get(task);
    if (asked && asked.tool === tool) {
      const late = HandoffText.yes(HandoffText.waiting(task));
      return (await HandoffDesk.within(asked.done, HandoffDesk.wait(args) * 1000, late)).text;
    }
    const entry = this.entry(task);
    const got = await this.send('agent_updates', {
      chat_id: entry.chatId,
      wait_seconds: HandoffDesk.wait(args),
      ...(args.after === undefined ? {} : { after: HandoffDesk.count(args.after, 'after') }),
    });
    const board = (got.board as HandoffState[] | undefined) ?? [];
    this.parts.book.tell(board);
    return HandoffText.report(
      entry,
      board[0] ?? null,
      (got.news as UpdateLine[] | undefined) ?? [],
      Number(got.cursor ?? 0),
      this.parts.link(entry.chatId),
    );
  }

  private async states(): Promise<HandoffState[]> {
    return ((await this.send('agent_updates', {})).board as HandoffState[] | undefined) ?? [];
  }

  /** 이 앱을 거쳐 맡긴 세션만: 다른 세션의 id로 물으면 없는 것과 같다 */
  private entry(task: string): HandoffEntry {
    const entry = this.parts.book.get(task);
    if (!entry) throw new HandoffError('이 컴퓨터에서 맡긴 세션이 아니에요');
    return entry;
  }

  private async send(tool: string, args: object): Promise<Row> {
    const got = await this.parts.server(tool, args);
    if ('refused' in got) throw new HandoffError(got.refused.message || '서버가 받지 않았어요');
    return got.value;
  }

  private static async within(
    done: Promise<ToolAnswer>,
    ms: number,
    late: ToolAnswer,
  ): Promise<ToolAnswer> {
    let timer: NodeJS.Timeout | undefined;
    const over = new Promise<ToolAnswer>((resolve) => {
      timer = setTimeout(() => resolve(late), ms);
    });
    return Promise.race([done, over]).finally(() => clearTimeout(timer));
  }

  private static failed(error: unknown): ToolAnswer {
    return HandoffText.no(
      error instanceof HandoffError
        ? error.message
        : '서버에 닿지 못했어요. 잠시 뒤 다시 해 주세요',
    );
  }

  private static where(raw: unknown): Where {
    if (raw === undefined || raw === null) return 'copy';
    if (raw === 'copy' || raw === 'here' || raw === 'none') return raw;
    throw new HandoffError('where는 copy · here · none 중 하나예요');
  }

  private static text(raw: unknown, name: string, max: number): string {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text || text.length > max) throw new HandoffError(`${name}은 1~${max}자로 적어 주세요`);
    return text;
  }

  private static uuid(raw: unknown, name: string): string {
    if (typeof raw !== 'string' || !UUID.test(raw))
      throw new HandoffError(`${name}은 UUID로 적어 주세요`);
    return raw.toLowerCase();
  }

  private static count(raw: unknown, name: string): number {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0)
      throw new HandoffError(`${name}은 0 이상의 정수예요`);
    return raw;
  }

  private static wait(args: Row): number {
    if (args.wait_seconds === undefined) return 0;
    return Math.min(HandoffDesk.count(args.wait_seconds, 'wait_seconds'), 25);
  }
}
