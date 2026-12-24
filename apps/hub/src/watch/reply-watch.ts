import { randomUUID } from 'node:crypto';
import type { DeskWindowFull } from '../desktop/desk-overview';
import { DeskSight } from '../desktop/desk-sight';
import { type ChatLine, type ChatPage, freshLines, samePerson } from './chat-lines';
import {
  type Draft,
  type EndReason,
  PAUSED,
  type PauseReason,
  type SendResult,
  type WatchPhase,
  type WatchPlan,
} from './watch-plan';

// 답장을 기다리는 대화창 하나 (V5b, docs/허브.md 5z-3장). 3초마다 작은 사진(96×60)을 견주고 바뀌었을 때만 읽는다.
// 상대의 말이 끝나고 20초가 조용하면 heard: 서버가 그 세션의 Moda를 깨운다. Moda가 쓴 답은 사람이 눌러야 나간다.
// 그 창이 아닌 것은 찍지 않는다: 최소화 · 다른 사이트 · 다른 대화가 되면 paused로 쉬고, 돌아오면 이어 본다

/** 바뀌었다고 보는 칸 수 (5760칸 가운데). 재어 보니 새 말은 666칸부터, 쓰다 만 글 · 목록의 숫자는 9칸까지 */
const CHANGED = 24;
const READ_GAP_MS = 6_000;
/** 입력 중이거나 늘 움직이는 창(움직이는 그림)은 덜 읽는다 */
const READ_SLOW_MS = 15_000;
const QUIET_MS = 20_000;
const FAILS_MAX = 3;
/** 지켜보는 하나가 읽는 횟수의 한도 (구독을 다 쓰지 않게) */
export const READS_MAX = 240;
/** Moda를 깨우는 횟수의 한도 */
const TURNS_MAX = 30;

export interface WatchParts {
  /** 지금 떠 있는 창들 */
  readonly windows: () => Promise<readonly DeskWindowFull[]>;
  readonly thumb: (window: string) => Promise<Uint8Array>;
  /** 그 창의 지금 사이트 (브라우저만) */
  readonly site: (w: DeskWindowFull) => Promise<string | null>;
  readonly read: (w: DeskWindowFull, signal: AbortSignal) => Promise<ChatPage | null>;
  /** 이 앱에 써도 되는가. paused는 이 컴퓨터의 멈춤 */
  readonly allowed: () => 'ok' | 'paused' | 'no_grant';
  readonly send: (watch: ReplyWatch, text: string) => Promise<SendResult>;
  /** 모습이 바뀌었다 (앱 화면 · 서버) */
  readonly changed: (watch: ReplyWatch) => void;
  readonly now?: () => number;
}

export class ReplyWatch {
  /** 지금 이 대화를 맡은 일. 깨울 때마다 새 일이 된다 */
  taskId: string;
  phase: WatchPhase = 'watching';
  pause: PauseReason | null = null;
  ended: EndReason | null = null;
  replies = 0;
  /** 몇 번째 깨움인가 (서버가 같은 깨움을 두 번 받아도 한 번만 연다) */
  n = 0;
  draft: Draft | null = null;
  private lines: readonly ChatLine[];
  /** 아직 답하지 않은 상대의 말 */
  private pending: ChatLine[] = [];
  /** Moda가 읽은 만큼 (pending의 개수) */
  private told = 0;
  private quietFrom = 0;
  private typing = false;
  private last: Uint8Array | null = null;
  private seen: Uint8Array | null = null;
  private readAt = 0;
  private reads = 0;
  private fails = 0;
  private busy = false;
  private readonly abort = new AbortController();
  private readonly now: () => number;

  constructor(
    readonly plan: WatchPlan,
    taskId: string,
    first: ChatPage,
    private readonly parts: WatchParts,
  ) {
    this.taskId = taskId;
    this.lines = first.lines;
    this.now = parts.now ?? Date.now;
  }

  get state(): WatchPhase | 'paused' | 'stopped' {
    if (this.ended) return 'stopped';
    return this.phase === 'watching' && this.pause ? 'paused' : this.phase;
  }

  get reason(): string | null {
    return this.ended ?? this.pause;
  }

  /** Moda에게 줄 대화 (pc_watch_read). 준 만큼을 기억해 그 뒤에 온 말을 놓치지 않는다 */
  tell(): { lines: readonly ChatLine[]; fresh: readonly ChatLine[] } {
    this.told = this.pending.length;
    return { lines: this.lines, fresh: [...this.pending] };
  }

  /** 앱 카드에 보일 상대의 말 */
  get heard(): readonly ChatLine[] {
    return this.pending.length > 0 ? this.pending : this.lines.slice(-1);
  }

  /** Moda가 쓴 답을 사람에게 내민다. 받을 수 없으면 까닭 */
  propose(text: string): 'ended' | 'sending' | 'new_message' | 'answered' | null {
    if (this.ended) return 'ended';
    if (this.phase === 'sending') return 'sending';
    if (this.pending.length > this.told) return 'new_message';
    if (this.lines.at(-1)?.who !== 'them') return 'answered';
    this.draft = { id: randomUUID(), text, error: null };
    this.phase = 'drafted';
    this.parts.changed(this);
    return null;
  }

  /** 사람이 보내지 않기를 눌렀다: 이 말에는 답하지 않고 계속 지켜본다 */
  drop(draftId: string): void {
    if (this.phase === 'drafted' && this.draft?.id === draftId) this.settle();
  }

  /** 사람이 보내기를 눌렀다. 보내기 직전에 창을 한 번 더 읽는다: 그사이 새 말이 왔으면 보내지 않는다 */
  async release(draftId: string, text: string): Promise<void> {
    if (this.ended || this.phase !== 'drafted' || this.draft?.id !== draftId) return;
    this.phase = 'sending';
    this.parts.changed(this);
    while (this.busy) await new Promise((r) => setTimeout(r, 50));
    if (!(await this.check(draftId))) return;
    const result = await this.parts
      .send(this, text)
      .catch((error: Error): SendResult => ({ state: 'failed', why: error.message }));
    if (this.ended) return;
    if (result.state === 'failed') return this.back(text, result.why);
    if (result.state === 'unseen') return this.stop('unseen');
    this.replies += 1;
    this.lines = [...this.lines, { who: 'me', text }];
    if (this.replies >= this.plan.max) return this.stop('max');
    this.last = null;
    this.seen = null;
    this.settle();
  }

  /** 서버가 알린 그 깨움의 지금 모습 */
  turned(n: number, state: 'busy' | 'working' | 'done' | 'failed' | 'gone', taskId: string | null) {
    if (this.ended || n !== this.n) return;
    if (state === 'gone') return this.stop('gone');
    if (taskId) this.taskId = taskId;
    // 답을 쓰지 않고 끝났다: 답할 말이 아니었다. 그사이 온 새 말이 있으면 그것으로 다시 깨운다
    if ((state === 'done' || state === 'failed') && this.phase === 'heard')
      this.settle(this.told || this.pending.length);
  }

  stop(reason: EndReason): void {
    if (this.ended) return;
    this.ended = reason;
    this.draft = null;
    this.abort.abort();
    this.parts.changed(this);
  }

  /** 3초마다 한 번. 앞의 것이 아직 돌면 넘긴다 */
  async tick(): Promise<void> {
    if (this.busy || this.ended || this.phase === 'sending') return;
    this.busy = true;
    try {
      await this.step();
    } catch {
      // 창이 막 닫혔거나 손가락이 답하지 않았다: 다음에 다시 본다
    } finally {
      this.busy = false;
    }
  }

  private async step(): Promise<void> {
    // 사람이 누르기를 기다리는 답은 시간이 지나도 둔다
    if (this.phase === 'watching' && this.now() >= this.plan.until) return this.stop('time');
    const w = await this.window();
    if (typeof w === 'string') {
      // 돌아오면 다시 읽는다: 그사이 다른 대화가 열렸을 수 있다
      this.seen = null;
      return this.rest(w);
    }
    if (w === null) return;
    const gray = await this.parts.thumb(w.window);
    const still = this.last !== null && DeskSight.cells(this.last, gray) < CHANGED;
    const moved = this.seen === null || DeskSight.cells(this.seen, gray) >= CHANGED;
    this.last = gray;
    const since = this.now() - this.readAt;
    const gap = this.typing ? READ_SLOW_MS : READ_GAP_MS;
    if (moved && since >= gap && (still || since >= READ_SLOW_MS)) {
      if (await this.look(w)) this.seen = gray;
      return;
    }
    const quiet = this.now() - this.quietFrom >= QUIET_MS;
    if (
      this.phase === 'watching' &&
      this.pending.length > 0 &&
      !moved &&
      !this.typing &&
      !this.pause &&
      quiet
    ) {
      if (this.n >= TURNS_MAX) return this.stop('reads');
      this.phase = 'heard';
      this.n += 1;
      this.parts.changed(this);
    }
  }

  /** 찍어도 되는 창. 아니면 쉬는 까닭, 끝났으면 null */
  private async window(): Promise<DeskWindowFull | PauseReason | null> {
    const allowed = this.parts.allowed();
    if (allowed === 'paused') return 'paused';
    const end = (reason: EndReason) => {
      this.stop(reason);
      return null;
    };
    if (allowed === 'no_grant') return end('no_grant');
    const w = (await this.parts.windows()).find(
      (x) => x.window === this.plan.window && x.app === this.plan.app,
    );
    if (!w) return end('window_gone');
    if (w.minimized) return 'minimized';
    if (this.plan.site !== null && (await this.parts.site(w)) !== this.plan.site)
      return 'other_site';
    return w;
  }

  /** 창을 읽어 새 말을 가린다. 읽었으면 true */
  private async look(w: DeskWindowFull): Promise<boolean> {
    this.readAt = this.now();
    this.reads += 1;
    if (this.reads > READS_MAX) {
      this.stop('reads');
      return false;
    }
    const page = await this.parts.read(w, this.abort.signal).catch(() => null);
    if (this.ended) return false;
    if (page === null) {
      this.fails += 1;
      if (this.fails >= FAILS_MAX) this.rest('unreadable');
      return false;
    }
    this.fails = 0;
    if (!samePerson(page.with, this.plan.partner)) {
      this.rest('other_chat');
      return true;
    }
    if (page.group) {
      this.stop('group');
      return true;
    }
    const fresh = freshLines(this.lines, page.lines);
    if (fresh === null) {
      this.rest('scrolled');
      return true;
    }
    this.rest(null);
    this.typing = page.typing;
    if (page.typing) this.quietFrom = this.now();
    this.lines = page.lines;
    if (fresh.length > 0) this.took(fresh);
    return true;
  }

  private took(fresh: readonly ChatLine[]): void {
    const mine = fresh.map((l) => l.who).lastIndexOf('me');
    // 사람이 직접 답했다: 그 앞의 말에는 답하지 않는다
    if (mine >= 0) {
      this.pending = [];
      this.told = 0;
    }
    this.pending.push(...fresh.slice(mine + 1));
    this.quietFrom = this.now();
    if (this.phase === 'sending') return;
    if (this.phase === 'drafted' || mine >= 0) {
      this.draft = null;
      this.phase = 'watching';
      this.parts.changed(this);
    }
  }

  /** 보내기 직전의 확인. 그대로 보내도 되면 true */
  private async check(draftId: string): Promise<boolean> {
    const text = this.draft?.text ?? '';
    const before = this.lines;
    try {
      const w = await this.window();
      if (this.ended) return false;
      if (w === null || typeof w === 'string') {
        this.back(text, PAUSED[w ?? 'unreadable']);
        return false;
      }
      this.seen = null;
      const read = await this.look(w);
      if (this.ended) return false;
      if (!read || this.pause) {
        this.back(text, PAUSED[this.pause ?? 'unreadable']);
        return false;
      }
    } catch {
      this.back(text, PAUSED.unreadable);
      return false;
    }
    const fresh = freshLines(before, this.lines) ?? [];
    if (fresh.length === 0 && this.draft?.id === draftId) return true;
    this.phase = 'watching';
    this.draft = null;
    this.parts.changed(this);
    return false;
  }

  /** 보내지 못했다: 쓴 글을 그대로 두고 까닭을 보인다 */
  private back(text: string, why: string): void {
    this.phase = 'drafted';
    this.draft = { id: randomUUID(), text, error: why };
    this.parts.changed(this);
  }

  /** 이 차례가 끝났다. handled만큼은 다룬 말로 친다 */
  private settle(handled = this.pending.length): void {
    this.pending = this.pending.slice(handled);
    this.told = 0;
    this.draft = null;
    this.phase = 'watching';
    this.quietFrom = this.now();
    this.parts.changed(this);
  }

  private rest(reason: PauseReason | null): void {
    if (this.pause === reason) return;
    this.pause = reason;
    this.parts.changed(this);
  }
}
