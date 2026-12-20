import { ActingLock } from './acting-lock';
import type { BookCommand, CommandBook } from './command-book';
import { DeskQuiet } from './desktop/desk-quiet';
import type { Confirm, Hands } from './hands';
import { LoginError } from './hub-login';
import type { L2 } from './l2';
import { type Grant, type Hand, Permits } from './permits';
import type { PreviewMode } from './preview-mode';
import { type Envelope, Protocol, ProtocolError, type UpType } from './protocol';
import type { RunObserver } from './run-board';
import type { ScriptSpec, StepSpec } from './script';
import { ScriptRun } from './script-run';
import type { ShellProcs } from './shell/shell-procs';

// 서버와의 연결 하나 (docs/허브.md 4장). wss://<서버>/api/hub에 기기 토큰으로 붙어 hello를 보내고,
// grants · script · reply · stop · commands(명령 책, T8c)를 받아 ScriptRun에 넘긴다. 끊기면 1 · 2 · 4 … 30초 간격으로 다시 붙는다.
// 스크립트는 id마다 한 번만 돈다 (다시 붙으면 서버가 끝나지 않은 것을 다시 보낸다)

/** 웹소켓의 필요한 부분 (Node 22의 전역 WebSocket, 시험은 가짜) */
export interface Socket {
  readonly readyState: number;
  send(text: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open' | 'close', fn: () => void): void;
  addEventListener(type: 'message', fn: (event: { data: unknown }) => void): void;
}

export type SocketFactory = (url: string, token: string) => Socket;

export interface HubIdentity {
  readonly name: string;
  readonly os: 'macos' | 'windows' | 'linux';
  readonly arch: string;
  readonly appVersion: string;
}

export interface HubLinkOptions {
  readonly server: string;
  /** 허브 기기 토큰. 함수면 연결할 때마다 묻는다 (끝나 가면 새로 받는 HubLogin.token). 거절(LoginError)이면 다시 붙지 않는다 */
  readonly token: string | (() => Promise<string>);
  readonly identity: HubIdentity;
  readonly hands: Hands;
  readonly l2: L2;
  readonly confirm: Confirm;
  readonly socket?: SocketFactory;
  /** 상태가 바뀔 때 (앱 화면의 머리 · 권한 탭) */
  readonly onStatus?: (status: HubStatus) => void;
  /** 스크립트의 시작 · 사건 · Moda의 답 (앱 화면의 지금 탭, RunBoard) */
  readonly observer?: RunObserver;
  /** 서버의 빠른 모델이 답했다 (l2.answer, T2) */
  readonly onL2Answer?: (re: string, body: Readonly<Record<string, unknown>>) => void;
  /** 오래 도는 명령 (H3b): 목록은 state.procs로, 서버의 proc.stop으로 끈다 */
  readonly procs?: ShellProcs;
  /** 명령 책 (T8c): hello에 판을 싣고, 서버의 commands로 바꾼다 */
  readonly book?: CommandBook;
  /** 이 컴퓨터의 미리 보기 모드 (H4h) */
  readonly preview?: PreviewMode;
}

export interface HubStatus {
  readonly name: string;
  readonly connected: boolean;
  readonly hubId: string | null;
  readonly paused: boolean;
  readonly running: number;
  /** 연결을 받지 않은 까닭 (refused) */
  readonly refused: string | null;
  /** 이 컴퓨터에 있는 손 */
  readonly hands: readonly Hand[];
  readonly grants: readonly Grant[];
}

/** Node 22+의 WebSocket은 headers를 받는다 (undici) */
const nodeSocket: SocketFactory = (url, token) =>
  new (WebSocket as unknown as new (u: string, o: object) => Socket)(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

export class HubLink {
  private static readonly OPEN = 1;
  private socket: Socket | null = null;
  private hubId: string | null = null;
  private permits = Permits.none();
  private refused: string | null = null;
  private closing = false;
  private backoff = 1000;
  private readonly runs = new Map<string, ScriptRun>();
  /** 그 컴퓨터의 사람이 쉰 초 (모르면 null) */
  private userIdle: number | null = null;
  /** 손을 대는 스크립트는 한 번에 하나 (H3c) */
  private readonly lock = new ActingLock();
  /**
   * 끝난 스크립트의 마지막 script.end (200개). 끊긴 사이에 끝나 서버가 모르면, 다시 붙어 서버가 다시 보낼 때
   * 돌리지 않고 이 끝을 다시 알린다 (스크립트는 id마다 한 번만 돈다)
   */
  private readonly ended = new Map<string, Readonly<Record<string, unknown>>>();

  constructor(private readonly options: HubLinkOptions) {}

  connect(): void {
    this.closing = false;
    const token = this.options.token;
    if (typeof token === 'string') {
      this.open(token);
      return;
    }
    token().then(
      (value) => {
        if (!this.closing) this.open(value);
      },
      (error: Error) => {
        if (error instanceof LoginError) {
          this.refused = 'login';
          this.notify();
          return;
        }
        this.retry();
      },
    );
  }

  private open(token: string): void {
    const url = `${this.options.server.replace(/^http/, 'ws').replace(/\/+$/, '')}/api/hub`;
    const socket = (this.options.socket ?? nodeSocket)(url, token);
    this.socket = socket;
    socket.addEventListener('open', () => {
      this.backoff = 1000;
      this.send('hello', {
        ...this.options.identity,
        hands: this.options.hands.names,
        l2: { ready: this.options.l2.ready, model: this.options.l2.model },
        ...(this.options.book?.version ? { commandsVersion: this.options.book.version } : {}),
      });
    });
    socket.addEventListener('message', (event) => this.receive(event.data));
    socket.addEventListener('close', () => this.closed(socket));
  }

  close(): void {
    this.closing = true;
    for (const run of this.runs.values()) run.stop('허브를 껐어요');
    this.socket?.close(1000);
  }

  /** 그 컴퓨터의 사람이 멈춤 · 풀기 (트레이). 멈추면 도는 스크립트도 멈춘다 */
  pause(paused: boolean): void {
    if (paused) for (const run of this.runs.values()) run.stop('그 컴퓨터에서 멈췄어요');
    this.send('pause', { paused });
  }

  /**
   * 멈춤 단축키 · 트레이의 멈추기 (H4h 2026-12-19): 도는 스크립트를 모두 멈추고 서버에 알린다.
   * 서버는 이 컴퓨터를 향한 대화의 도는 일을 거둔다. 허브를 멈춤 상태로 두지는 않는다 (다음 일은 받는다)
   */
  halt(reason: 'hotkey' | 'tray'): number {
    const stopped = this.runs.size;
    for (const run of this.runs.values()) run.stop('그 컴퓨터에서 멈췄어요');
    this.send('halt', { reason });
    return stopped;
  }

  /** 그 컴퓨터의 사람이 스크립트 하나를 멈춘다 (앱 화면의 멈추기) */
  stopRun(scriptId: string): void {
    this.runs.get(scriptId)?.stop('그 컴퓨터에서 멈췄어요');
  }

  /** 그 컴퓨터에서 권한 하나 끄기 */
  grantOff(grantId: string): void {
    if (this.permits.has(grantId)) this.send('grant.off', { grantId });
  }

  /** L2가 뜨거나 내려갔다 · 오래 도는 명령이 늘거나 줄었다 */
  l2Changed(): void {
    const procs = this.options.procs;
    this.send('state', {
      l2: { ready: this.options.l2.ready, model: this.options.l2.model },
      ...(procs ? { procs: procs.list().slice(0, 10) } : {}),
      ...(this.userIdle !== null ? { user_idle_s: this.userIdle } : {}),
    });
  }

  /** 그 컴퓨터의 사람이 쉰 초 (배경 창 모드, 5i). 쓰는 중 · 아님이 바뀔 때만 서버에 알린다 */
  noteIdle(seconds: number): void {
    const was = this.userIdle;
    this.userIdle = seconds;
    const inUse = (s: number) => s < DeskQuiet.IN_USE_S;
    if (was === null || inUse(was) !== inUse(seconds)) this.l2Changed();
  }

  /** 서버의 빠른 모델에게 묻는다 (T2). 보낸 봉투의 id, 연결이 없으면 null */
  askL2(ask: object): string | null {
    return this.hubId === null ? null : this.send('l2.ask', { ask });
  }

  get connected(): boolean {
    return this.hubId !== null;
  }

  procsChanged(): void {
    this.l2Changed();
  }

  get status(): HubStatus {
    return {
      name: this.options.identity.name,
      connected: this.hubId !== null,
      hubId: this.hubId,
      paused: this.permits.paused,
      running: this.runs.size,
      refused: this.refused,
      hands: this.options.hands.names,
      grants: this.permits.list,
    };
  }

  private receive(raw: unknown): void {
    let msg: ReturnType<typeof Protocol.readDown>;
    try {
      msg = Protocol.readDown(JSON.parse(String(raw)));
    } catch (error) {
      // 서버와 판이 다르다: 버리고 알린다 (연결은 둔다)
      const why = error instanceof ProtocolError ? error.problems.join(', ') : 'JSON이 아니에요';
      console.warn(`허브: 서버 메시지를 버렸어요 (${why})`);
      return;
    }
    if (msg.type === 'refused') {
      this.refused = msg.code;
      this.closing = true;
      this.notify();
      return;
    }
    this.handle(msg);
  }

  private handle(msg: Envelope): void {
    const d = msg.data as Record<string, unknown>;
    switch (msg.type) {
      case 'welcome':
        this.hubId = d.hubId as string;
        this.refused = null;
        // 다시 붙으면 서버의 목록을 지금 것으로 맞춘다 (끊긴 사이 끝난 명령)
        if (this.options.procs) this.procsChanged();
        break;
      case 'grants':
        this.permits = new Permits(d.paused as boolean, d.grants as Grant[]);
        if (this.permits.paused) for (const run of this.runs.values()) run.stop('멈춰 있어요');
        break;
      case 'script':
        this.start(d.id as string, d.script as ScriptSpec, d.dryRun as boolean);
        break;
      case 'reply':
        if (!this.runs.has(d.id as string)) break;
        this.options.observer?.replied(d.id as string, d.steps as StepSpec[]);
        this.runs.get(d.id as string)?.reply(d.steps as StepSpec[]);
        break;
      case 'stop':
        this.runs.get(d.id as string)?.stop('Moda나 관리자가 멈췄어요');
        break;
      case 'proc.stop':
        try {
          this.options.procs?.stop(d.procId);
        } catch {
          // 이미 끝나 없는 명령: 목록을 다시 보내 서버가 맞춘다
          this.procsChanged();
        }
        break;
      case 'commands':
        this.options.book?.put(d.version as string, d.commands as BookCommand[]);
        return;
      case 'l2.answer':
        this.options.onL2Answer?.(d.re as string, d);
        return;
      case 'error':
        console.warn(`허브: 서버가 메시지를 받지 않았어요 (${d.code as string})`);
        break;
    }
    this.notify();
  }

  private start(id: string, script: ScriptSpec, dryRun: boolean): void {
    if (this.runs.has(id)) return;
    const end = this.ended.get(id);
    if (end) {
      this.send('event', end);
      return;
    }
    const run = new ScriptRun(id, script, dryRun, {
      hands: this.options.hands,
      l2: this.options.l2,
      confirm: this.options.confirm,
      confirmMs: this.options.confirm.waitMs,
      lock: this.lock,
      permits: () => this.permits,
      preview: () => this.options.preview?.on ?? false,
      emit: (kind, data, result) => {
        const event = {
          scriptId: id,
          kind,
          ...(Object.keys(data).length ? { data } : {}),
          ...(result === undefined ? {} : { result: HubLink.capped(result) }),
        };
        if (kind === 'script.end') this.remember(id, event);
        if (kind === 'script.end') this.options.preview?.skipped(HubLink.previewed(result));
        this.options.observer?.event(id, kind, data);
        this.send('event', event);
      },
    });
    this.runs.set(id, run);
    this.options.observer?.started(id, script, dryRun);
    this.notify();
    run
      .run()
      .catch((error: Error) => console.warn(`허브: 스크립트가 멈췄어요 (${error.message})`))
      .finally(() => {
        this.runs.delete(id);
        this.notify();
      });
  }

  private remember(id: string, end: Readonly<Record<string, unknown>>): void {
    this.ended.set(id, end);
    if (this.ended.size > 200) this.ended.delete(this.ended.keys().next().value as string);
  }

  private send(type: UpType, data: Readonly<Record<string, unknown>>): string | null {
    const socket = this.socket;
    if (!socket || socket.readyState !== HubLink.OPEN) return null;
    const msg = Protocol.up(type, data);
    socket.send(JSON.stringify(msg));
    return msg.id;
  }

  private closed(socket: Socket): void {
    if (this.socket !== socket) return;
    this.socket = null;
    this.hubId = null;
    this.permits = Permits.none();
    this.notify();
    this.retry();
  }

  /** 1초부터 두 배씩 30초까지 기다렸다 다시 붙는다 */
  private retry(): void {
    if (this.closing) return;
    const wait = this.backoff;
    this.backoff = Math.min(this.backoff * 2, 30_000);
    setTimeout(() => {
      if (!this.closing) this.connect();
    }, wait).unref?.();
  }

  private notify(): void {
    this.options.onStatus?.(this.status);
  }

  /** 결과의 previewed 수 (미리 보기 모드에서 넘긴 쓰기 동작) */
  static previewed(result: unknown): number {
    const list = (result as { previewed?: unknown } | undefined)?.previewed;
    return Array.isArray(list) ? list.length : 0;
  }

  /** 결과 본문은 128KB까지 (서버 한도). 넘으면 잘렸다고만 */
  static capped(result: unknown): unknown {
    const text = JSON.stringify(result) ?? 'null';
    return text.length <= 128 * 1024 ? result : { truncated: true, bytes: text.length };
  }
}
