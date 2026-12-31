import { randomUUID } from 'node:crypto';
import { laneOf } from './acting-lane';
import { ActingLock } from './acting-lock';
import type { Guest } from './guest';
import { type AskedFrom, type Confirm, type Hands, modeOf } from './hands';
import { type L2, NO_L2 } from './l2';
import type { CopyFolder, Permits } from './permits';
import type { PreviewMode } from './preview-mode';
import type { UpType } from './protocol';
import type { RunObserver } from './run-board';
import type { RunDeps } from './run-deps';
import { RunDid } from './run-did';
import type { Emit, ScriptSpec, StepSpec } from './script';
import { ScriptRun } from './script-run';

/** 서버에 보내지 않는 칸과 그 자리에 적는 말 */
const SCREEN: Readonly<Record<string, string>> = { image: '[그림]', read: '[읽은 글]' };

/** 스크립트를 돌리는 데 쓰는 것 (HubLink가 준다) */
export interface RunsDeps {
  readonly hands: Hands;
  readonly l2: L2;
  readonly confirm: Confirm;
  readonly permits: () => Permits;
  /** 준비된 사본들: 사본 안의 일은 사본마다 줄을 선다 */
  readonly copies?: () => readonly CopyFolder[];
  readonly preview?: PreviewMode;
  readonly observer?: RunObserver;
  /** 서버에 보낸다. 연결이 없으면(또는 hello 전) null */
  readonly send: (type: UpType, data: Readonly<Record<string, unknown>>) => string | null;
  /** 도는 수가 바뀌었다 (앱 화면) */
  readonly notify: () => void;
}

/**
 * 앱의 로컬 스크립트(M3)의 메시지 줄: 서버와 끊겨 있어도 손은 돌고, 기록(script.local · 사건)은 여기 쌓였다가
 * 다시 붙으면(welcome) 차례대로 올린다. 서버가 원본이라 버리지 않는다. 한도를 넘으면 새 로컬 스크립트를 막는다 (offline_full)
 */
export class LocalOutbox {
  static readonly MAX = 1000;
  private readonly queue: { type: UpType; data: Readonly<Record<string, unknown>> }[] = [];

  constructor(
    private readonly send: RunsDeps['send'],
    /** 보낸 script.local의 봉투 id (서버가 error의 re로 거절을 알린다) */
    private readonly sent: (
      type: UpType,
      data: Readonly<Record<string, unknown>>,
      id: string,
    ) => void,
  ) {}

  get full(): boolean {
    return this.queue.length >= LocalOutbox.MAX;
  }

  get size(): number {
    return this.queue.length;
  }

  /** 앞에 쌓인 것이 없으면 바로 보내고, 아니면 줄 끝에 (차례를 지킨다) */
  push(type: UpType, data: Readonly<Record<string, unknown>>): void {
    if (this.queue.length === 0 && this.deliver(type, data)) return;
    this.queue.push({ type, data });
  }

  /** 다시 붙었다: 쌓인 것을 차례대로. 보낸 수 */
  flush(): number {
    let n = 0;
    while (this.queue.length > 0) {
      const head = this.queue[0];
      if (!head || !this.deliver(head.type, head.data)) break;
      this.queue.shift();
      n += 1;
    }
    return n;
  }

  private deliver(type: UpType, data: Readonly<Record<string, unknown>>): boolean {
    const id = this.send(type, data);
    if (id !== null) this.sent(type, data, id);
    return id !== null;
  }
}

/** 스크립트 하나를 돌리는 방식: 서버가 보낸 것 · 앱의 로컬 MCP로 앱이 먼저 돌린 것(M3) */
export interface StartOptions {
  /** 로컬 스크립트: 사건을 LocalOutbox로, 끝까지 watch에 알린다 */
  readonly local?: { readonly watch: Emit };
  /** 이 스크립트가 보는 권한 (로컬 스크립트는 끊겨도 마지막으로 받은 권한) */
  readonly permits?: () => Permits;
  /** 허락받은 남이 시킨 일 (O5b): 그 사람의 허락 안에서만, 이 컴퓨터의 L2 없이 */
  readonly guest?: Guest;
  /** 사람이 이미 글과 상대를 보고 누른 보내기인가 (V5b). true면 보낼 때 다시 묻지 않는다 */
  readonly sends?: RunDeps['sends'];
  /** 시킨 대화 */
  readonly chat?: RunDeps['chat'];
  /** 화면을 빌릴 작업. 없으면 서버가 맡긴 일로 본다 */
  readonly owner?: string;
}

// 이 컴퓨터에서 도는 스크립트들 (HubLink에서 나눔, M3 2026-12-20). 스크립트는 id마다 한 번만 돈다.
// 손을 대는 스크립트는 닿는 것끼리 차례대로(ActingLock, 서버 것 · 로컬 것 함께). 끝난 것의 마지막 script.end는 200개까지 기억해
// 끊긴 사이 끝나 서버가 다시 보내면 돌리지 않고 그 끝을 다시 알린다
export class HubRuns {
  private static readonly RESULT_MAX = 384 * 1024;
  private readonly runs = new Map<string, ScriptRun>();
  private readonly ended = new Map<string, Readonly<Record<string, unknown>>>();
  /** 남이 시킨 도는 스크립트 (O5b): 허락이 끝나면 멈춘다 */
  private readonly guests = new Map<string, () => boolean>();
  private readonly lock = new ActingLock(() => this.deps.hands.handover());
  /** 로컬 스크립트들 (M3). 서버가 다시 보내도 새로 돌리지 않는다 */
  private readonly locals = new Set<string>();
  readonly outbox: LocalOutbox;

  constructor(
    private readonly deps: RunsDeps,
    sent: (type: UpType, data: Readonly<Record<string, unknown>>, id: string) => void = () => {},
  ) {
    this.outbox = new LocalOutbox(deps.send, sent);
  }

  get size(): number {
    return this.runs.size;
  }

  has(id: string): boolean {
    return this.runs.has(id);
  }

  stopAll(summary: string): void {
    for (const run of this.runs.values()) run.stop(summary);
  }

  /** 그 작업이 끝났다: 빌린 화면을 다음 작업에 */
  leave(owner: string): void {
    this.lock.leave(owner);
  }

  stop(id: string, summary: string): void {
    this.runs.get(id)?.stop(summary);
  }

  /** 허락이 바뀌었거나 하나가 끝났다: 더는 허락 안이 아닌 스크립트를 멈춘다 (도는 명령도 함께 죽는다) */
  recheckGuests(): void {
    for (const [id, still] of [...this.guests])
      if (!still()) this.runs.get(id)?.stop('허락이 끝났어요');
  }

  /** Moda의 답: 물은 자리부터 이 단계들로 */
  reply(id: string, steps: readonly StepSpec[]): boolean {
    const run = this.runs.get(id);
    if (!run) return false;
    this.deps.observer?.replied(id, steps);
    run.reply(steps);
    return true;
  }

  /**
   * 서버가 보낸 스크립트. local이면(다시 붙어 서버가 다시 보낸 로컬 스크립트) 앱이 쥐고 있을 때만 그대로 두고,
   * 쥐고 있지 않으면(앱이 다시 켜졌다) 새로 돌리지 않고 끝을 알린다: 기다리던 Moda가 없다
   */
  fromServer(id: string, script: ScriptSpec, dryRun: boolean, local: boolean, guest?: Guest): void {
    if (local && !this.runs.has(id) && !this.ended.has(id)) {
      this.deps.send('event', {
        scriptId: id,
        kind: 'script.end',
        data: { status: 'failed', summary: '앱이 다시 켜져 이어 하지 않았어요' },
        result: { outputs: [] },
      });
      return;
    }
    this.start(id, script, dryRun, { guest });
  }

  /** 돌린다. 이미 돌거나 끝난 id면 그대로 (끝났으면 그 끝을 다시 알린다) */
  start(id: string, script: ScriptSpec, dryRun: boolean, opts: StartOptions = {}): void {
    if (this.runs.has(id)) return;
    const end = this.ended.get(id);
    if (end) {
      if (!this.locals.has(id)) this.deps.send('event', end);
      return;
    }
    const { local = null, guest } = opts;
    const owner = opts.owner ?? (guest ? `guest:${guest.name}` : 'server');
    if (local) this.locals.add(id);
    const deps = this.deps;
    const did = new RunDid(script, dryRun);
    const from = HubRuns.from(opts);
    const run = new ScriptRun(id, script, dryRun, {
      hands: deps.hands,
      l2: guest ? NO_L2 : deps.l2,
      confirm: from ? { ask: (q) => deps.confirm.ask(q, from()) } : deps.confirm,
      confirmMs: deps.confirm.waitMs,
      lock: this.lock,
      lane: (steps) => {
        const copies = deps.copies?.() ?? [];
        const once = opts.owner === undefined && this.closes(steps);
        const lane = { ...laneOf(steps, script.scope, deps.hands, copies, owner), once };
        return opts.sends ? { ...lane, now: true } : lane;
      },
      permits: guest ? () => guest.permits : (opts.permits ?? deps.permits),
      guest: guest?.name,
      sends: opts.sends,
      chat: opts.chat,
      preview: () => deps.preview?.on ?? false,
      emit: (kind, plain, result) => {
        const data = did.mark(kind, plain, result);
        const at = kind === 'step.fail' && data.code === 'locked' ? from?.() : undefined;
        if (at) deps.confirm.blocked?.(at, script.goal);
        const event = {
          scriptId: id,
          kind,
          ...(Object.keys(data).length ? { data } : {}),
          ...(result === undefined
            ? {}
            : { result: HubRuns.capped(local ? HubRuns.withoutScreen(result) : result) }),
        };
        if (kind === 'script.end') this.remember(id, event);
        if (kind === 'script.end') deps.preview?.skipped(HubRuns.previewed(result));
        deps.observer?.event(id, kind, data);
        if (local) {
          this.outbox.push('event', event);
          local.watch(kind, data, result);
        } else deps.send('event', event);
      },
    });
    this.runs.set(id, run);
    if (guest) this.guests.set(id, () => guest.permits.still(script.scope));
    deps.observer?.started(id, script, dryRun, guest?.name ?? null, opts.chat ?? null);
    deps.notify();
    run
      .run()
      .catch((error: Error) => console.warn(`허브: 스크립트가 멈췄어요 (${error.message})`))
      .finally(() => {
        this.runs.delete(id);
        this.guests.delete(id);
        deps.notify();
      });
  }

  /** 이 컴퓨터의 Moda가 시킨 것이면 어느 일인지. 사람이 방금 눌러 보내는 답(sends)은 아니다 */
  private static from(opts: StartOptions): (() => AskedFrom | undefined) | null {
    const { owner, chat, sends, guest } = opts;
    if (!owner || sends || guest) return null;
    return () => {
      const chatId = chat?.();
      return chatId !== undefined && chatId !== owner ? { taskId: owner, chatId } : undefined;
    };
  }

  /** 화면을 쓰는 스크립트 사이에 하나 (사람이 앱에서 누른 것) */
  async alone<T>(run: () => Promise<T>): Promise<T> {
    const id = randomUUID();
    const lane = { copy: null, screen: id, all: false, now: true };
    await this.lock.take(id, lane, new AbortController().signal, () => {});
    try {
      return await run();
    } finally {
      this.lock.release(id);
    }
  }

  /**
   * 무언가를 하고 끝나는 스크립트인가. 서버가 맡긴 것은 언제 작업이 끝나는지 모른다: 보고 끝났으면 본 것을 이어서 누르고,
   * 하고 끝났으면(hub_do · 명령) 바로 넘겨도 된다. 붙들고 있으면 같은 말을 이어받은 이 컴퓨터의 Moda가 1분을 기다린다
   */
  private closes(steps: readonly StepSpec[]): boolean {
    const last = steps.at(-1);
    if (last?.kind !== 'exact') return false;
    const verb = this.deps.hands.verb(last.hand, last.verb);
    return verb !== null && modeOf(verb, last.args ?? {}) !== 'read';
  }

  private remember(id: string, end: Readonly<Record<string, unknown>>): void {
    this.ended.set(id, end);
    if (this.ended.size > 200) {
      const oldest = this.ended.keys().next().value as string;
      this.ended.delete(oldest);
      this.locals.delete(oldest);
    }
  }

  /** 결과의 previewed 수 (미리 보기 모드에서 넘긴 쓰기 동작) */
  static previewed(result: unknown): number {
    const list = (result as { previewed?: unknown } | undefined)?.previewed;
    return Array.isArray(list) ? list.length : 0;
  }

  /**
   * 결과 본문은 384KB까지 (서버 한도). 넘으면 잘렸다고만. 화면 사진 하나(240KB, base64로 320KB)가 들어가야 한다:
   * 128KB였을 때는 복잡한 화면의 사진이 잘려 Moda가 화면을 못 보고 정했다 (V1 2026-12-22)
   */
  static capped(result: unknown): unknown {
    const bytes = Buffer.byteLength(JSON.stringify(result) ?? 'null');
    return bytes <= HubRuns.RESULT_MAX ? result : { truncated: true, bytes };
  }

  /** 로컬 스크립트(pc_*)의 그림과 화면에서 읽은 글(V4)은 앱 안의 Moda가 이미 받았다: 서버에는 보내지 않는다 */
  static withoutScreen(result: unknown): unknown {
    return JSON.parse(
      JSON.stringify(result, (key, value) =>
        typeof value === 'string' && SCREEN[key] ? SCREEN[key] : value,
      ),
    );
  }
}
