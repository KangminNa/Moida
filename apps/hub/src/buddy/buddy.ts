import type { LiveLine } from '../ask/live-line';
import type { RunView } from '../run-board';
import type { BuddyChoice } from './buddy-prefs';

// 따라다니는 O.D가 보일 것 (V2, docs/허브.md 5p장). 자리와 움직임은 껍데기(tauri/src/buddy.rs)가, 그리기는 app/buddy.js가 한다.
// 재료는 셋이다:
//   앱 안의 Moda가 알리는 줄 live{taskId, chatId, title, doing, thought, state} (러너의 AppLive)
//   이 컴퓨터에서 도는 스크립트 (RunBoard). 서버의 Moda가 시킨 것도 여기에 걸린다
//   서버의 상태판: 끝났거나 기다리는 대화가 사람의 답 · 승인을 기다리는지 (board)
//   사람이 직접 연 Claude Code · Codex의 상태 (5p-3, DirectSessions). Moda의 일이 아니라서 멈춤 · 말 걸기와 이어지지 않는다
// 일이 없으면 쉬는 모습(idle)으로 남아 누르면 바로 말할 수 있다 (5p-2). 로그인했고 설정이 켜져 있고 사람이 숨기지 않았을 때만
// O.D는 하나다. 답을 기다리는 대화 → 막 끝난 일(8초) → 손대는 일 → 생각하는 일 → 실패 차례로 하나를 보이고 나머지는 +N

export type BuddyMood = 'idle' | 'work' | 'hand' | 'wait' | 'done' | 'fail' | 'halt';

export interface BuddyView {
  readonly mood: BuddyMood | null;
  readonly title: string;
  readonly doing: string;
  readonly thought: string;
  /** 보이지 않은 다른 세션 수 */
  readonly more: number;
  /** Moda가 하는 일의 수 (보이는 것까지). 직접 연 세션은 세지 않는다 */
  readonly moda: number;
  /** 보이는 것이 사람이 직접 연 세션인가 */
  readonly outside: boolean;
  readonly chatId: string | null;
  /** 이어서 하시는 것을 보는 중(stuck · look) · 배운 것(learned) · 배우지 않은 까닭(note) (8r-3장) */
  readonly after?: 'stuck' | 'look' | 'learned' | 'note';
}

/** 서버의 상태판에서 읽은 대화의 모습. ask는 사람에게 물은 것 */
export interface ChatStanding {
  readonly state: string;
  readonly ask: string | null;
}

interface Item {
  readonly key: string;
  readonly chatId: string | null;
  title: string;
  doing: string;
  thought: string;
  mood: 'work' | 'wait' | 'done' | 'fail';
  readonly outside?: boolean;
  /** 이때 저절로 사라진다 */
  until: number | null;
}

export interface BuddyOptions {
  readonly show: (view: BuddyView) => void;
  /** 대화의 지금 모습. 모르면(옛 서버 · 끊김) null */
  readonly board: (chatId: string) => Promise<ChatStanding | null>;
  /** 말을 걸 수 있나 (서버에 로그인했나) */
  readonly ready: () => boolean;
}

const NONE: BuddyView = {
  mood: null,
  title: '',
  doing: '',
  thought: '',
  more: 0,
  moda: 0,
  outside: false,
  chatId: null,
};
const IDLE: BuddyView = { ...NONE, mood: 'idle' };

export class Buddy {
  static readonly DONE_MS = 8_000;
  /** 스크립트 하나가 끝나고 다음 것이 오기까지 남아 있는 시간 (깜빡이지 않게) */
  static readonly LINGER_MS = 4_000;
  /** 직접 연 세션의 오류를 보이는 시간 */
  static readonly FAIL_MS = 60_000;
  static readonly HALT_MS = 2_000;
  static readonly TELL_MS = 20_000;
  /** 대화를 알 수 없는 일(나눈 일)이 기다릴 때 남기는 시간 */
  static readonly WAIT_MAX_MS = 10 * 60_000;
  /** 서버에 다시 묻는 사이 */
  static readonly ASK_MS = 20_000;
  /** 숨긴 뒤 스크립트가 이만큼 없었으면 다음 것은 새 일로 본다 */
  static readonly QUIET_MS = 60_000;
  private static readonly RANK = { wait: 0, done: 1, work: 2, fail: 3 } as const;

  private readonly items = new Map<string, Item>();
  private run: RunView | null = null;
  /** 막 끝난 스크립트의 마지막 모습 */
  private trail: { view: BuddyView; until: number } | null = null;
  private ranAt = 0;
  private haltedUntil = 0;
  /** 사람이 숨긴 일들. 여기 없는 일이 생기면 다시 보인다 */
  private muted: Set<string> | null = null;
  /** 사람이 숨겼다: 새 일이 보일 때까지 쉬는 모습도 두지 않는다 */
  private away = false;
  private stay = true;
  private thoughts = true;
  private on = true;
  private last = JSON.stringify(NONE);
  private timer: NodeJS.Timeout | null = null;
  private asking: NodeJS.Timeout | null = null;

  constructor(private readonly options: BuddyOptions) {}

  set(choice: BuddyChoice): void {
    this.on = choice.show;
    this.thoughts = choice.thoughts;
    this.stay = choice.stay;
    this.draw();
  }

  /** 로그인 · 로그아웃: 쉬는 모습을 다시 본다 */
  here(): void {
    this.draw();
  }

  /** 이 컴퓨터에서 Moda가 하는 일이 있나 (A2: 그동안 온 맡기기는 늘 묻는다) */
  get working(): boolean {
    return this.run !== null || this.own().some((i) => i.mood === 'work');
  }

  /** 러너의 live 줄 */
  heard(line: LiveLine): void {
    const { taskId: key, chatId, state } = line;
    if (state === 'ready') return;
    // 같은 대화의 앞 회차는 새 회차가 대신한다
    if (chatId)
      for (const old of [...this.items.values()])
        if (old.chatId === chatId && old.key !== key) this.items.delete(old.key);
    if (state === 'gone') this.items.delete(key);
    else {
      const item: Item = {
        key,
        chatId,
        title: line.title,
        doing: line.doing,
        thought: line.thought || (this.items.get(key)?.thought ?? ''),
        mood: 'work',
        until: null,
      };
      if (state === 'done' || state === 'failed') {
        item.mood = state === 'done' ? 'done' : 'fail';
        item.thought = '';
        if (state === 'done') item.until = Date.now() + Buddy.DONE_MS;
      }
      if (state === 'waiting') {
        item.thought = '';
        item.mood = 'wait';
        item.doing = '승인을 기다려요';
        if (chatId === null) item.until = Date.now() + Buddy.WAIT_MAX_MS;
      }
      this.items.set(key, item);
      if (state === 'waiting' || state === 'done') void this.ask();
    }
    this.draw();
  }

  /** 이 컴퓨터에서 도는 스크립트가 바뀌었다 */
  ran(run: RunView | null): void {
    if (this.run && !run) {
      const view = this.hand(this.run);
      this.trail = { view: { ...view, mood: 'work' }, until: Date.now() + Buddy.LINGER_MS };
    }
    if (run) this.trail = null;
    this.unmute();
    this.ranAt = Date.now();
    this.run = run;
    this.draw();
  }

  /** 지켜보는 대화의 답이 사람이 누르기를 기다린다 (V5b). 없으면 null */
  asks(title: string | null): void {
    const [key, doing] = ['reply-watch', '보내기를 기다려요'];
    if (title === null) this.items.delete(key);
    else
      this.items.set(key, {
        key,
        chatId: null,
        title,
        doing,
        thought: '',
        mood: 'wait',
        until: null,
      });
    this.draw();
  }

  /** 사람이 직접 연 세션 하나의 상태가 바뀌었다 (5p-3). null이면 치운다 */
  direct(key: string, now: Pick<Item, 'title' | 'doing' | 'mood'> | null): void {
    this.items.delete(key);
    const keep = now?.mood === 'done' ? Buddy.DONE_MS : now?.mood === 'fail' ? Buddy.FAIL_MS : 0;
    const until = keep > 0 ? Date.now() + keep : null;
    if (now) this.items.set(key, { ...now, key, chatId: null, thought: '', outside: true, until });
    this.draw();
  }

  /** 같은 파일을 고치는 다른 세션이 있다 (5p-6): 잠깐 알리고 사라진다. 자세한 것은 앱 화면에 있다 */
  tells(key: string, said: Pick<Item, 'title' | 'doing'>): void {
    const until = Date.now() + Buddy.TELL_MS;
    this.items.set(key, {
      ...said,
      ...{ key, chatId: null, thought: '', mood: 'wait', outside: true, until },
    });
    this.draw();
  }

  /** 사람이 멈췄다 */
  halted(): void {
    this.forget();
    this.trail = null;
    this.haltedUntil = Date.now() + Buddy.HALT_MS;
    this.draw();
  }

  /** 사람이 숨겼다: 끝난 것은 치우고, 지금 하는 일들은 새 일이 생길 때까지 보이지 않는다 */
  hide(): void {
    for (const i of [...this.items.values()])
      if (i.mood === 'done' || i.mood === 'fail') this.items.delete(i.key);
    this.muted = new Set(this.items.keys());
    this.away = true;
    this.draw();
  }

  /** 사람이 그 세션을 열었다: 끝난 것 · 실패를 치운다 */
  opened(chatId: string | null): void {
    for (const i of [...this.items.values()])
      if (i.chatId === chatId && (i.mood === 'done' || i.mood === 'fail')) this.items.delete(i.key);
    this.draw();
  }

  /** 로그아웃 · 앱 끄기 · 러너가 끝남 */
  clear(): void {
    this.forget();
    this.trail = null;
    this.draw();
    if (this.asking) clearTimeout(this.asking);
    this.asking = null;
  }

  /** Moda의 일들 */
  private own(): Item[] {
    return [...this.items.values()].filter((i) => !i.outside);
  }

  private forget(): void {
    for (const i of this.own()) this.items.delete(i.key);
  }

  view(): BuddyView {
    const now = this.now();
    if (now.mood !== null || !this.on || !this.stay || this.away) return now;
    return this.options.ready() ? IDLE : NONE;
  }

  /** 하는 일의 모습. 없으면 NONE */
  private now(): BuddyView {
    if (!this.on) return NONE;
    if (Date.now() < this.haltedUntil) return { ...NONE, mood: 'halt', doing: '멈췄어요' };
    // 같은 차례면 나중에 시작한 것부터 (줄이 올 때마다 바뀌지 않게 시작한 차례로)
    const items = [...this.items.values()].reverse().filter((i) => !this.muted?.has(i.key));
    // 같은 모습이면 Moda의 일이 먼저다
    const rank = (i: Item) => Buddy.RANK[i.mood] * 2 + (i.outside ? 1 : 0);
    items.sort((a, b) => rank(a) - rank(b));
    const first = items[0];
    const still = this.muted === null ? (this.trail?.view ?? null) : null;
    if (
      this.run &&
      this.muted === null &&
      (!first || first.outside || first.mood === 'work' || first.mood === 'fail')
    )
      return this.hand(this.run);
    if (first && !(first.mood === 'fail' && still))
      return {
        mood: first.mood,
        title: first.title,
        doing: first.doing,
        thought: this.thoughts ? first.thought : '',
        more: items.length - 1,
        moda: items.filter((i) => !i.outside).length,
        outside: first.outside === true,
        chatId: first.chatId,
      };
    return still ?? NONE;
  }

  /** 손대는 모습. 일하는 세션이 하나면 그 세션의 손이다. 여럿이면 어느 세션인지 몰라 목표만 적는다 */
  private hand(run: RunView): BuddyView {
    const all = [...this.items.values()];
    const working = this.own().filter((i) => i.mood === 'work');
    // 허락받은 남의 일이면 내 세션의 손이 아니다 (O5b)
    const own = working.length === 1 && !run.by ? working[0] : undefined;
    const now = run.steps.find((s) => s.state === 'now')?.label;
    return {
      mood: 'hand',
      title: run.by ? `${run.by} 님이 쓰는 중` : (own?.title ?? run.goal.slice(0, 60)),
      doing: (now ?? run.goal).slice(0, 80),
      thought: this.thoughts ? (own?.thought ?? '') : '',
      more: all.length - (own ? 1 : 0),
      moda: this.own().length + (own ? 0 : 1),
      outside: false,
      chatId: own?.chatId ?? null,
    };
  }

  /** 때가 된 것을 치우고, 바뀌었으면 보낸다 */
  private draw(): void {
    const now = Date.now();
    if (this.run) this.ranAt = now;
    for (const i of [...this.items.values()])
      if (i.until !== null && i.until <= now) this.items.delete(i.key);
    if (this.trail && this.trail.until <= now) this.trail = null;
    this.unmute();
    if (this.now().mood !== null) this.away = false;
    const view = this.view();
    const key = JSON.stringify(view);
    if (key !== this.last) {
      this.last = key;
      this.options.show(view);
    }
    const next = Math.min(
      ...[...this.items.values()].map((i) => i.until ?? Number.POSITIVE_INFINITY),
      this.trail?.until ?? Number.POSITIVE_INFINITY,
      this.haltedUntil > now ? this.haltedUntil : Number.POSITIVE_INFINITY,
    );
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (next === Number.POSITIVE_INFINITY) return;
    this.timer = setTimeout(() => this.draw(), next - now + 1);
    this.timer.unref?.();
  }

  /** 숨긴 뒤 새 일이 생겼거나 숨긴 일이 모두 끝났으면 다시 보인다 */
  private unmute(): void {
    const { muted } = this;
    if (muted === null) return;
    const keys = [...this.items.keys()];
    for (const key of [...muted]) if (!this.items.has(key)) muted.delete(key);
    const quiet = keys.length === 0 && Date.now() - this.ranAt > Buddy.QUIET_MS;
    if (keys.some((key) => !muted.has(key)) || quiet) this.muted = null;
  }

  /** 기다리거나 막 끝난 대화를 서버에 묻는다: 승인 · 물음이면 기다림으로, 아니면 원래대로. 기다리는 동안 이어 묻는다 */
  private async ask(): Promise<void> {
    if (this.asking) clearTimeout(this.asking);
    this.asking = null;
    const open = [...this.items.values()].filter(
      (i) => i.chatId !== null && (i.mood === 'wait' || i.mood === 'done'),
    );
    await Promise.all(
      open.map(async (item) => {
        const now = await this.options.board(item.chatId as string).catch(() => null);
        if (now && this.items.get(item.key) === item) this.settle(item, now);
      }),
    );
    this.draw();
    const waiting = [...this.items.values()].some((i) => i.chatId !== null && i.mood === 'wait');
    if (!waiting || this.asking) return;
    this.asking = setTimeout(() => void this.ask(), Buddy.ASK_MS);
    this.asking.unref?.();
  }

  private settle(item: Item, now: ChatStanding): void {
    if (now.state === 'waiting_approval' || now.ask) {
      item.mood = 'wait';
      item.until = null;
      item.doing = now.state === 'waiting_approval' ? '승인을 기다려요' : (now.ask as string);
    } else if (item.mood === 'wait') {
      // 나눈 일을 기다리는 중이면 working. 그 밖에는 사람이 이미 답했거나 끝난 것
      if (now.state === 'working') item.doing = '이어서 할 때를 기다려요';
      else this.items.delete(item.key);
      item.mood = 'work';
    }
  }
}
