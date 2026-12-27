import { HandError } from '../hands';
import type { Json } from '../site/site-call';
import { type Row, rowsOf } from './flow-rows';

// 사이트의 목록 하나를 때마다 불러 새것을 가린다 (docs/허브.md 8p장). AI를 부르지 않는다.
// 처음 보는 번호가 있으면 2분 모아 한 묶음으로 서버에 알리고, 서버가 받았다고 한 뒤에만 넘긴 것으로 친다.
// 묶음을 만들 때마다 파일에 먼저 적는다: 앱이 꺼졌다 켜져도 빠뜨리거나 두 번 알리지 않는다

/** 쉬는 까닭. 풀리면 스스로 이어 간다 */
export type Rest = 'login' | 'tab' | 'chrome' | 'slow' | 'no_grant' | 'paused';
/** 끝난 까닭. 다시 배우거나 켜야 한다 */
export type End = 'changed' | 'api_gone';

export interface Batch {
  readonly id: string;
  readonly marks: readonly string[];
  /** 모으기 시작한 때 */
  readonly since: number;
  /** 아는 것이 목록에 하나도 없었다: 그 사이의 것을 못 봤을 수 있다 */
  readonly missed: boolean;
  /** 서버에 알렸고 답을 모른다. 이동안 묶음은 바뀌지 않는다 */
  readonly sent: boolean;
}

/** 파일에 남는 것 하나. 읽은 글은 없다 */
export interface FlowSaved {
  readonly id: string;
  readonly taskId: string;
  readonly site: string;
  readonly name: string;
  /** 목록을 읽는 API의 이름과 넣는 값 */
  readonly api: string;
  readonly args: Readonly<Record<string, unknown>>;
  /** 새것을 가리는 칸 (items[].id) */
  readonly key: string;
  readonly minutes: number;
  readonly instruction: string;
  readonly on: boolean;
  readonly ended: End | null;
  readonly seen: readonly string[];
  readonly batch: Batch | null;
  /** 앞 묶음의 답을 기다리는 동안 온 것 */
  readonly next: Batch | null;
  /** 넘긴 묶음들 (Moda가 다시 읽을 때) */
  readonly told: readonly { readonly id: string; readonly marks: readonly string[] }[];
}

export interface FlowParts {
  readonly ask: (flow: FlowSaved, signal: AbortSignal) => Promise<Json>;
  /** 지금 확인해도 되는가. 아니면 쉬는 까닭 */
  readonly rest: (flow: FlowSaved) => Rest | null;
  readonly newId: () => string;
  /** 서버에 새것이 있다고 알린다. 내용은 없다. 못 보냈으면 false */
  readonly tell: (flow: FlowSaved, batch: Batch) => boolean;
  /** 파일에 적는다 */
  readonly keep: () => void;
  /** 모습이 바뀌었다 (서버 · 앱 화면) */
  readonly changed: () => void;
  readonly now?: () => number;
}

/** 서버의 답: 열었다(working · done · failed) · 지금은 못 연다(busy · limit) · 세션이 없다(gone) */
export type Turned = 'working' | 'done' | 'failed' | 'busy' | 'limit' | 'gone';

const MIN = 60_000;
const GATHER_MS = 2 * MIN;
const AGAIN_MS = MIN;
const LIMIT_MS = 10 * MIN;
/** Chrome이 꺼져 있을 때: 붙을 때마다 허용 창이 뜰 수 있어 드물게 */
const CHROME_MS = 30 * MIN;
const SEEN_MAX = 5000;
const TOLD_MAX = 5;
const FAILS_MAX = 3;

const RESTS: Readonly<Record<string, Rest>> = {
  login_needed: 'login',
  not_found: 'tab',
  no_hand: 'chrome',
  no_grant: 'no_grant',
  paused: 'paused',
};

export class SiteFlow {
  rest: Rest | null = null;
  checkedAt: number | null = null;
  private saved_: FlowSaved;
  private readonly seen: Set<string>;
  /** 줄의 글. 앱이 켜진 동안만 */
  private readonly rows = new Map<string, Json>();
  private checkAt = 0;
  private tellAt = 0;
  private fails = 0;
  private busy = false;
  private readonly now: () => number;

  constructor(
    saved: FlowSaved,
    private readonly parts: FlowParts,
  ) {
    this.saved_ = saved;
    this.seen = new Set(saved.seen);
    this.now = parts.now ?? Date.now;
  }

  get saved(): FlowSaved {
    return this.saved_;
  }

  get state(): 'watching' | 'paused' | 'off' | 'stopped' {
    if (this.saved_.ended) return 'stopped';
    if (!this.saved_.on) return 'off';
    return this.rest ? 'paused' : 'watching';
  }

  get reason(): Rest | End | null {
    return this.saved_.ended ?? (this.saved_.on ? this.rest : null);
  }

  /** 지금 목록에 있는 것은 모두 본 것으로 친다 */
  baseline(rows: readonly Row[]): number {
    this.note(rows);
    this.checkedAt = this.now();
    this.checkAt = this.now() + this.saved_.minutes * MIN;
    this.put({ seen: [...this.seen] });
    return rows.length;
  }

  /** 웹 · 앱에서 켜고 끈다. 다시 켜면 끝난 까닭을 지우고 바로 확인한다 */
  turn(on: boolean): void {
    if (this.saved_.on === on && (!on || !this.saved_.ended)) return;
    this.fails = 0;
    this.checkAt = 0;
    this.rest = null;
    this.put({ on, ended: on ? null : this.saved_.ended });
    this.parts.changed();
  }

  /** 때가 되었으면 확인하고, 모은 것이 있으면 알린다 */
  async tick(signal: AbortSignal): Promise<void> {
    if (this.busy || !this.saved_.on) return;
    this.busy = true;
    try {
      const now = this.now();
      const { batch } = this.saved_;
      const ripe = batch !== null && !batch.sent && now - batch.since >= GATHER_MS;
      // 알리기 직전에 한 번 더 본다: 그사이 온 것도 같은 묶음에
      if (!this.saved_.ended && (now >= this.checkAt || (ripe && now >= this.tellAt)))
        await this.check(signal);
      if (signal.aborted) return;
      this.tellIfDue();
    } finally {
      this.busy = false;
    }
  }

  /** 서버에 다시 붙었다: 답을 모르는 묶음은 바로 다시 알린다 */
  reconnected(): void {
    this.tellAt = 0;
    if (this.saved_.batch?.sent) this.tellIfDue();
  }

  /** 서버의 답 */
  turned(batchId: string, state: Turned): void {
    const { batch, next, told } = this.saved_;
    if (batch?.id !== batchId || !batch.sent) return;
    if (state === 'gone') {
      this.put({ on: false });
      this.parts.changed();
      return;
    }
    if (state === 'busy' || state === 'limit') {
      this.tellAt = this.now() + (state === 'busy' ? AGAIN_MS : LIMIT_MS);
      // 열리지 않았다: 그사이 온 것을 한 묶음으로 합친다
      const marks = [...batch.marks, ...(next?.marks ?? [])];
      const missed = batch.missed || (next?.missed ?? false);
      this.put({ batch: { ...batch, marks, missed, sent: false }, next: null });
      return;
    }
    const kept = [...told, { id: batch.id, marks: batch.marks }].slice(-TOLD_MAX);
    this.put({ batch: next, next: null, told: kept });
    this.forgetRows();
  }

  /** 묶음의 줄들 (pc_flow read). 앱이 다시 켜졌으면 목록을 한 번 더 부른다. gone: 목록에서 사라져 읽지 못한 것 */
  async read(batchId: string, signal: AbortSignal): Promise<{ rows: Json[]; gone: number } | null> {
    const { batch, told } = this.saved_;
    const one = batch?.id === batchId ? batch : told.find((b) => b.id === batchId);
    if (!one) return null;
    if (one.marks.some((m) => !this.rows.has(m)))
      for (const { mark, row } of rowsOf(
        await this.parts.ask(this.saved_, signal),
        this.saved_.key,
      ) ?? [])
        if (one.marks.includes(mark)) this.rows.set(mark, row);
    const rows = one.marks.flatMap((m) => (this.rows.has(m) ? [this.rows.get(m) as Json] : []));
    return { rows, gone: one.marks.length - rows.length };
  }

  private async check(signal: AbortSignal): Promise<void> {
    const stop = this.parts.rest(this.saved_);
    if (stop) {
      this.checkAt = this.now() + AGAIN_MS;
      this.become(stop);
      return;
    }
    let answer: Json;
    try {
      answer = await this.parts.ask(this.saved_, signal);
    } catch (error) {
      if (!signal.aborted) this.failed(error);
      return;
    }
    const rows = rowsOf(answer, this.saved_.key);
    if (rows === null) {
      this.failed(new HandError('stale_target', '줄에 번호가 없어요'));
      return;
    }
    this.fails = 0;
    this.checkedAt = this.now();
    this.checkAt = this.now() + this.saved_.minutes * MIN;
    this.become(null);
    const fresh = rows.filter((r) => !this.seen.has(r.mark));
    const missed = this.seen.size > 0 && rows.length > 0 && fresh.length === rows.length;
    this.note(rows);
    if (fresh.length === 0) return;
    for (const { mark, row } of fresh) this.rows.set(mark, row);
    this.gather(
      fresh.map((r) => r.mark),
      missed,
    );
  }

  private gather(marks: readonly string[], missed: boolean): void {
    const { batch, next } = this.saved_;
    const later = batch?.sent === true;
    const into = later ? next : batch;
    const grown: Batch = into
      ? { ...into, marks: [...into.marks, ...marks], missed: into.missed || missed }
      : { id: this.parts.newId(), marks, since: this.now(), missed, sent: false };
    this.put({ seen: [...this.seen], ...(later ? { next: grown } : { batch: grown }) });
  }

  private tellIfDue(): void {
    const { batch } = this.saved_;
    const now = this.now();
    if (!batch || now < this.tellAt || now - batch.since < GATHER_MS) return;
    if (this.parts.rest(this.saved_) === 'paused') return;
    // 보내기 전에 적는다: 보낸 뒤 앱이 꺼져도 같은 묶음을 다시 알린다
    if (!batch.sent) this.put({ batch: { ...batch, sent: true } });
    this.tellAt = now + AGAIN_MS;
    this.parts.tell(this.saved_, this.saved_.batch as Batch);
  }

  private failed(error: unknown): void {
    this.checkAt = this.now() + AGAIN_MS;
    const code = error instanceof HandError ? error.code : 'timeout';
    if (code === 'ambiguous') {
      this.end('api_gone');
      return;
    }
    if (code === 'stale_target' || code === 'out_of_scope') {
      this.fails += 1;
      if (this.fails >= FAILS_MAX) this.end('changed');
      return;
    }
    const rest = RESTS[code] ?? 'slow';
    if (rest === 'chrome') this.checkAt = this.now() + CHROME_MS;
    this.become(rest);
  }

  private end(ended: End): void {
    this.put({ ended });
    this.parts.changed();
  }

  private become(rest: Rest | null): void {
    if (this.rest === rest) return;
    this.rest = rest;
    this.parts.changed();
  }

  /** 본 번호로 친다. 지금 목록에 있는 것을 뒤로 옮겨, 넘칠 때 오래 보이지 않은 것부터 잊는다 */
  private note(rows: readonly Row[]): void {
    for (const { mark } of rows) {
      this.seen.delete(mark);
      this.seen.add(mark);
    }
    const max = Math.max(SEEN_MAX, rows.length * 2);
    for (const mark of this.seen) {
      if (this.seen.size <= max) break;
      this.seen.delete(mark);
    }
  }

  private forgetRows(): void {
    const { batch, told } = this.saved_;
    const keep = new Set([...told.flatMap((b) => b.marks), ...(batch?.marks ?? [])]);
    for (const mark of this.rows.keys()) if (!keep.has(mark)) this.rows.delete(mark);
  }

  private put(change: Partial<FlowSaved>): void {
    this.saved_ = { ...this.saved_, ...change };
    this.parts.keep();
  }
}
