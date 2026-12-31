import { randomUUID } from 'node:crypto';
import type { PushCaller } from '@moida/transcript';
import type { JobPlace } from './job-press';
import type { LiveLine } from './live-line';
import { addSpent, type Spent, spentLine } from './spent';
import { moreArgs, PHOTOS_ONLY, photoLine, type TalkMore } from './talk-more';
import { type SayState, type TalkNews, TalkSays } from './talk-says';

// 허브 앱에서 바로 시키기 (T7 2026-12-18, docs/허브.md 8d장).
// 앱 입력창의 말을 서버의 Moda에게 맡기고(MCP ask_agent), 그 대화의 소식을 긴 기다림으로 이어 받는다(agent_updates).
// 허브가 연 대화는 서버가 이 컴퓨터를 대상으로 정한다. 승인은 웹에서만. 이 객체 하나가 대화 하나다 (HubJobs가 바꿔 연다).
// 이 컴퓨터의 Moda가 쓰는 중인 답은 서버를 거치지 않고 러너의 live 줄로 바로 보인다 (heard, 2026-12-26)

export type TalkState =
  | 'idle'
  | 'sending'
  | 'working'
  | 'question'
  | 'approval'
  | 'done'
  | 'failed';
export type TalkError = 'no_login' | 'offline' | 'refused' | 'too_long';

export interface TalkLine {
  readonly kind: 'me' | 'progress' | 'question' | 'final' | 'failed';
  readonly text: string;
  readonly at: string;
  /** 일하는 중에 보낸 말의 번호와 상태 (TalkSays) */
  readonly n?: number;
  readonly say?: SayState;
  /** 붙인 사진 수 */
  readonly photos?: number;
  /** 이 앱에서 막 붙인 사진들의 id (화면이 가진 작은 그림을 찾는다) */
  readonly shots?: readonly string[];
}

export interface TalkView {
  readonly chatId: string | null;
  readonly state: TalkState;
  readonly lines: readonly TalkLine[];
  readonly error: TalkError | null;
  /** 거절의 까닭 한 줄 (refused) */
  readonly message: string | null;
  /** 이 컴퓨터의 Moda가 지금 하는 일과 쓰는 중인 글. 없으면 null */
  readonly live: TalkLive | null;
  /** 끝난 일에 걸린 시간 한 줄 */
  readonly spent: string | null;
}

export interface TalkLive {
  readonly doing: string;
  readonly text: string;
}

type Said = { readonly text: string; readonly at: string; readonly photos?: number };

interface Board {
  chat_id: string;
  state: string;
}

export class HubTalk {
  /** 서버 Chat.MESSAGE_MAX와 같다 */
  static readonly TEXT_MAX = 8000;
  static readonly LINES_MAX = 60;
  private static readonly WAIT_SECONDS = 25;
  private static readonly RETRY_MS = 5000;
  /** 소식의 종류 → 화면의 줄. 없는 종류(맡김 · 검토 · 하위 끝남)는 싣지 않는다. 일하는 중에 보낸 말과 읽음은 TalkSays가 */
  private static readonly SHOWN: Readonly<Record<string, TalkLine['kind']>> = {
    progress: 'progress',
    decision: 'progress',
    assumption: 'progress',
    question: 'question',
    reply: 'final',
    final: 'final',
    failed: 'failed',
  };
  /** 상태판의 state → 화면의 상태 */
  private static readonly STATES: Readonly<Record<string, TalkState>> = {
    asking: 'working',
    working: 'working',
    waiting_approval: 'approval',
    failed: 'failed',
    done: 'done',
  };

  private chatId: string | null = null;
  private state: TalkState = 'idle';
  private lines: readonly TalkLine[] = [];
  private says = new TalkSays();
  private error: TalkError | null = null;
  private message: string | null = null;
  private live: TalkLive | null = null;
  private spent: Spent | null = null;
  private cursor: number | null = null;
  /** 지금 따라가는 대화 (바뀌면 이전 고리는 멈춘다) */
  private following: string | null = null;
  /** 화면이 다른 작업으로 넘어갔다: 더 알리지 않고 따라가지 않는다 */
  private closed = false;
  /** 마지막으로 끝난 것을 본 때 */
  endedAt = '';

  constructor(
    private readonly caller: PushCaller,
    private readonly loggedIn: () => boolean,
    private readonly changed: (view: TalkView) => void,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((done) => setTimeout(done, ms)),
  ) {}

  view(): TalkView {
    return {
      chatId: this.chatId,
      state: this.state,
      lines: this.lines,
      error: this.error,
      message: this.message,
      live: this.live,
      spent: this.state === 'done' || this.state === 'failed' ? spentLine(this.spent) : null,
    };
  }

  /**
   * 입력창의 말: 대화가 있으면 이어서(질문의 답 · 일하는 중에 보낸 말), 없으면 새 대화.
   * redirect(H4h)면 하던 차례를 멈추고 이 말로 새 차례를 연다 (대화가 있을 때만). place는 새 대화가 일할 자리 (5d-2)
   */
  async send(
    raw: string,
    redirect = false,
    place?: JobPlace,
    more: TalkMore = { photos: [], tune: null },
  ): Promise<void> {
    const { photos } = more;
    const text = raw.trim() || (photos.length > 0 ? PHOTOS_ONLY : '');
    if (!text || this.state === 'sending') return;
    if (text.length > HubTalk.TEXT_MAX) return this.fail('too_long');
    if (!this.loggedIn()) return this.fail('no_login');
    const before = this.state;
    if (before !== 'working') this.spent = null;
    this.state = 'sending';
    this.error = null;
    this.message = null;
    const swap = redirect && this.chatId !== null && before === 'working';
    if (swap) this.lines = TalkSays.over(this.lines);
    this.push({
      kind: 'me',
      text,
      at: new Date().toISOString(),
      ...(swap ? { say: 'swap' as const } : {}),
      ...photoLine(photos.length, photos),
    });
    this.emit();
    let reply: Awaited<ReturnType<PushCaller['call']>>;
    try {
      reply = await this.caller.call('ask_agent', {
        request_id: randomUUID(),
        message: text,
        ...(this.chatId ? { chat_id: this.chatId } : HubTalk.placed(place)),
        ...(this.chatId && redirect ? { redirect: true } : {}),
        ...moreArgs(more),
        wait_seconds: 0,
      });
    } catch {
      this.state = before;
      return this.fail('offline');
    }
    if ('refused' in reply) {
      this.state = before;
      this.message = reply.refused.message || null;
      return this.fail('refused');
    }
    const id = String(reply.value.id ?? '');
    if (id && id !== this.chatId) {
      this.chatId = id;
      this.cursor = null;
    }
    this.state = 'working';
    this.emit();
    void this.follow();
  }

  /** 지난 대화를 연다: 사람이 한 말과 소식을 한 번에 받고, 끝나지 않았으면 이어 따라간다 */
  async load(chatId: string): Promise<void> {
    this.chatId = chatId;
    this.following = null;
    this.state = 'working';
    this.emit();
    try {
      const reply = await this.caller.call('agent_updates', { chat_id: chatId, wait_seconds: 0 });
      if (this.closed || this.chatId !== chatId) return;
      if ('refused' in reply) {
        this.refuse(reply.refused.message);
        return;
      }
      this.says = new TalkSays();
      this.lines = this.past(chatId, reply.value);
      this.cursor = null;
      if (this.take(chatId, { ...reply.value, news: [] })) return;
    } catch {
      if (this.closed) return;
      this.fail('offline');
    }
    void this.follow();
  }

  /** 보내지 못한 까닭을 보인다 */
  refuse(message: string): false {
    this.message = message || null;
    this.fail('refused');
    return false;
  }

  /** 화면이 떠났다 */
  close(): void {
    this.closed = true;
    this.following = null;
  }

  private static placed(place: JobPlace | undefined): Record<string, unknown> {
    if (!place) return {};
    const { kind, folder, copy, rivals = [] } = place;
    if (!folder) return { kind };
    return { kind, work_dir: folder, copy, ...(rivals.length > 0 ? { rivals } : {}) };
  }

  /** 지난 대화의 줄들: 회차마다 한 말(said) · 일하는 중에 보낸 말 · 소식을 때의 차례로 */
  private past(chatId: string, value: Record<string, unknown>): TalkLine[] {
    const said = (Array.isArray(value.said) ? value.said : []) as Said[];
    const news = (Array.isArray(value.news) ? value.news : []) as TalkNews[];
    let lines: readonly TalkLine[] = [];
    for (const n of news) {
      if (n.chat_id !== chatId) continue;
      lines = this.says.read(lines, n);
      const kind = HubTalk.SHOWN[n.kind];
      if (kind) lines = [...lines, { kind, text: n.text, at: n.created_at }];
      // 앞 회차에서 기다리던 말은 그 회차와 함께 끝났다
      if (n.kind === 'final' || n.kind === 'failed') lines = TalkSays.over(lines);
    }
    const first = said.map(
      (s): TalkLine => ({
        ...{ kind: 'me', text: s.text, at: s.at },
        ...photoLine(s.photos),
      }),
    );
    return [...first, ...lines].sort((a, b) => a.at.localeCompare(b.at)).slice(-HubTalk.LINES_MAX);
  }

  /** 러너의 live 줄 (AppLive). 이 대화의 것만 */
  heard(line: LiveLine): void {
    if (!this.chatId || line.chatId !== this.chatId) return;
    if (line.spent) this.spent = addSpent(this.spent, line.spent);
    if (line.state === 'ready') return;
    if (line.state === 'work') this.live = { doing: line.doing, text: line.text };
    // 끝: 서버의 답이 올 때까지 쓰던 글을 둔다
    else if (line.state === 'done') this.live = this.live && { doing: '', text: this.live.text };
    else this.live = null;
    this.emit();
  }

  /** 새 대화로 시작 (보내는 중이 아니면) */
  reset(): void {
    if (this.state === 'sending') return;
    this.chatId = null;
    this.following = null;
    this.cursor = null;
    this.lines = [];
    this.state = 'idle';
    this.error = null;
    this.message = null;
    this.live = null;
    this.spent = null;
    this.says = new TalkSays();
    this.emit();
  }

  /** 로그아웃: 따라가기를 멈추고 비운다 */
  stop(): void {
    this.reset();
  }

  /** 대화가 끝날 때까지(done · failed) 소식을 이어 받는다. 대화마다 고리 하나 */
  private async follow(): Promise<void> {
    const chatId = this.chatId;
    if (!chatId || this.closed || this.following === chatId) return;
    this.following = chatId;
    while (this.following === chatId) {
      let reply: Awaited<ReturnType<PushCaller['call']>>;
      try {
        reply = await this.caller.call('agent_updates', {
          chat_id: chatId,
          ...(this.cursor === null ? {} : { after: this.cursor }),
          wait_seconds: HubTalk.WAIT_SECONDS,
        });
      } catch {
        if (this.following !== chatId) return;
        this.fail('offline');
        await this.sleep(HubTalk.RETRY_MS);
        continue;
      }
      if (this.following !== chatId) return;
      if ('refused' in reply) {
        this.message = reply.refused.message || null;
        this.following = null;
        return this.fail('refused');
      }
      if (this.take(chatId, reply.value)) {
        this.following = null;
        return;
      }
    }
  }

  /** 받은 소식 · 상태판을 싣는다. 끝났으면 true */
  private take(chatId: string, value: Record<string, unknown>): boolean {
    const news = (Array.isArray(value.news) ? value.news : []) as TalkNews[];
    this.says.waited(news.length);
    for (const n of news) {
      if (n.chat_id !== chatId) continue;
      this.lines = this.says.read(this.lines, n).slice(-HubTalk.LINES_MAX);
      const kind = HubTalk.SHOWN[n.kind];
      if (kind) this.push({ kind, text: n.text, at: n.created_at });
      if (kind === 'final' || kind === 'failed') this.live = null;
    }
    if (typeof value.cursor === 'number') this.cursor = value.cursor;
    const board = ((Array.isArray(value.board) ? value.board : []) as Board[]).find(
      (b) => b.chat_id === chatId,
    );
    const last = this.lines.at(-1);
    const state = board ? (HubTalk.STATES[board.state] ?? 'working') : this.state;
    this.state = state === 'working' && last?.kind === 'question' ? 'question' : state;
    if (this.state === 'done' || this.state === 'failed') {
      this.lines = TalkSays.over(this.lines);
      // 회차는 끝났지만 따로 답할 말이 남았다
      if (this.says.owed) this.state = 'working';
    }
    if (this.state !== 'working') this.live = null;
    this.error = null;
    this.emit();
    const ended = this.state === 'done' || this.state === 'failed';
    if (ended) this.endedAt = new Date().toISOString();
    return ended;
  }

  private push(line: TalkLine): void {
    this.lines = [...this.lines, line].slice(-HubTalk.LINES_MAX);
  }

  private fail(error: TalkError): void {
    this.error = error;
    this.emit();
  }

  private emit(): void {
    if (!this.closed) this.changed(this.view());
  }
}
