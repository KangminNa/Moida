import type { Tool } from '@moida/transcript';
import { DeskQuiet } from './desktop/desk-quiet';
import { type Share, type ShareAsk, ShareDesk } from './guest';
import type { Confirm, Hands } from './hands';
import type { HubBooks } from './hub-books';
import { LoginError } from './hub-login';
import { HubRuns } from './hub-runs';
import type { HubStatus } from './hub-status';
import type { L2 } from './l2';
import { LocalScripts } from './local/local-scripts';
import { type Grant, Permits } from './permits';
import type { PreviewMode } from './preview-mode';
import { type Envelope, Protocol, ProtocolError, type UpType } from './protocol';
import type { RunObserver } from './run-board';
import type { ScriptSpec, StepSpec } from './script';
import type { SessionsScreen } from './sessions/session-auto';
import { type SessionOrders, SessionState } from './sessions/session-state';
import type { ShellProcs } from './shell/shell-procs';
import type { ReplyWatches } from './watch/reply-watches';
import type { Workspaces } from './workspace/workspaces';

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
  /** 명령 책 (T8c) · 앱별 사용법 (V3b): hello에 판을 싣고, 서버의 commands · notes로 바꾼다 */
  readonly books?: HubBooks;
  /** 이 컴퓨터의 미리 보기 모드 (H4h) */
  readonly preview?: PreviewMode;
  /** 웹의 세션 탭에서 누른 것 (L1: sessions.set · sessions.import) */
  readonly sessions?: SessionOrders;
  /** 저장소의 사본 (O2, docs/허브.md 5n) */
  readonly workspaces?: Pick<Workspaces, 'copies' | 'take'>;
  /** 답장을 기다리는 대화창 (V5b) */
  readonly watches?: Pick<ReplyWatches, 'hello' | 'take'>;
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
  private readonly copies = () => this.options.workspaces?.copies ?? [];
  private sessionsLast: Readonly<Record<string, unknown>> | null = null;
  /** 마지막으로 받은 권한: 끊겨도 둔다 (로컬 스크립트는 서버 없이도 돈다, M3). 받은 적 없으면 null */
  private known: Permits | null = null;
  private refused: string | null = null;
  private closing = false;
  private backoff = 1000;
  /** 그 컴퓨터의 사람이 쉰 초 (모르면 null) */
  private userIdle: number | null = null;
  /** 도는 스크립트들 (서버 것 · 로컬 것) */
  private readonly runs: HubRuns;
  private readonly shares = new ShareDesk(
    () => this.permits,
    () => this.runs.recheckGuests(),
  );
  /** 앱의 로컬 MCP(pc_*)가 돌린 스크립트들 (M3) */
  readonly local: LocalScripts;

  constructor(private readonly options: HubLinkOptions) {
    this.runs = new HubRuns(
      {
        hands: options.hands,
        l2: options.l2,
        confirm: options.confirm,
        permits: () => this.permits,
        preview: options.preview,
        observer: options.observer,
        // hello 앞에 다른 메시지를 보내면 서버가 연결을 닫는다: welcome 뒤에만
        send: (type, data) => (this.hubId === null ? null : this.send(type, data)),
        notify: () => this.notify(),
      },
      (type, data, id) => this.local.sent(type, data, id),
    );
    this.local = new LocalScripts(this.runs, () => this.known);
    options.books?.sendBy((trail) => this.runs.outbox.push('app.trail', trail));
  }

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
        ...this.options.books?.versions,
        ...this.options.watches?.hello,
      });
    });
    socket.addEventListener('message', (event) => this.receive(event.data));
    socket.addEventListener('close', () => this.closed(socket));
  }

  close(): void {
    this.closing = true;
    this.runs.stopAll('허브를 껐어요');
    this.socket?.close(1000);
  }

  /** 앱의 세션 탭을 서버에도 (L1): 웹의 세션 탭이 본다. 다시 붙을 때 마지막 것을 다시 보낸다 */
  sessionsState(screen: SessionsScreen): void {
    this.sessionsLast = SessionState.of(screen);
    this.send('sessions.state', this.sessionsLast);
  }

  /** 그 컴퓨터의 사람이 멈춤 · 풀기 (트레이). 멈추면 도는 스크립트도 멈춘다 */
  pause(paused: boolean): void {
    if (paused) this.runs.stopAll('그 컴퓨터에서 멈췄어요');
    // 끊겨 있어도 이 컴퓨터의 멈춤은 바로 (서버가 grants로 다시 맞춘다)
    if (this.known) this.known = this.known.pausedAs(paused);
    this.send('pause', { paused });
  }

  /**
   * 멈춤 단축키 · 트레이의 멈추기 (H4h 2026-12-19): 도는 스크립트를 모두 멈추고 서버에 알린다.
   * 서버는 이 컴퓨터를 향한 대화의 도는 일을 거둔다. 허브를 멈춤 상태로 두지는 않는다 (다음 일은 받는다)
   */
  halt(reason: 'hotkey' | 'tray'): number {
    const stopped = this.runs.size;
    this.runs.stopAll('그 컴퓨터에서 멈췄어요');
    this.send('halt', { reason });
    return stopped;
  }

  /** 그 컴퓨터의 사람이 스크립트 하나를 멈춘다 (앱 화면의 멈추기) */
  stopRun(scriptId: string): void {
    this.runs.stop(scriptId, '그 컴퓨터에서 멈췄어요');
  }

  /** 그 컴퓨터에서 권한 하나나 팀 사람의 허락 하나(O5b) 끄기 */
  grantOff(id: string): void {
    if (this.permits.has(id)) this.send('grant.off', { grantId: id });
    else if (this.shares.has(id)) this.send('share.off', { shareId: id });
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
      shares: this.shares.list,
      asks: this.shares.asks,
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
    if (this.options.books?.take(msg)) return;
    if (this.options.watches?.take(msg, (type, data) => this.send(type, data))) return;
    if (this.options.workspaces?.take(msg, (type, data) => this.send(type, data))) return;
    switch (msg.type) {
      case 'welcome':
        this.hubId = d.hubId as string;
        this.refused = null;
        // 다시 붙으면 서버의 목록을 지금 것으로 맞춘다 (끊긴 사이 끝난 명령)
        if (this.options.procs) this.procsChanged();
        // 끊긴 사이 쌓인 로컬 스크립트의 기록을 차례대로
        this.runs.outbox.flush();
        if (this.sessionsLast) this.send('sessions.state', this.sessionsLast);
        break;
      case 'grants':
        this.permits = new Permits(d.paused as boolean, d.grants as Grant[], this.copies);
        this.known = this.permits;
        this.shares.put((d.shares ?? []) as Share[], (d.asks ?? []) as ShareAsk[]);
        if (this.permits.paused) this.runs.stopAll('멈춰 있어요');
        break;
      case 'script':
        this.runs.fromServer(
          d.id as string,
          d.script as ScriptSpec,
          d.dryRun as boolean,
          d.local === true,
          d.guest ? this.shares.guest((d.guest as Pick<Share, 'personId'>).personId) : undefined,
        );
        break;
      case 'reply':
        this.runs.reply(d.id as string, d.steps as StepSpec[]);
        break;
      case 'stop':
        this.runs.stop(d.id as string, 'Moda나 관리자가 멈췄어요');
        break;
      case 'proc.stop':
        try {
          this.options.procs?.stop(d.procId);
        } catch {
          // 이미 끝나 없는 명령: 목록을 다시 보내 서버가 맞춘다
          this.procsChanged();
        }
        break;
      case 'l2.answer':
        this.options.onL2Answer?.(d.re as string, d);
        return;
      case 'sessions.set':
        this.options.sessions?.set(
          d.on as boolean,
          d.from as 'now' | 'all' | null,
          d.tools as Tool[] | null,
        );
        return;
      case 'sessions.import':
        this.options.sessions?.importNow();
        return;
      case 'error':
        console.warn(`허브: 서버가 메시지를 받지 않았어요 (${d.code as string})`);
        if (typeof d.re === 'string')
          this.local.refused(d.re, d.code as string, (d.message as string) ?? '');
        break;
    }
    this.notify();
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
    this.runs.recheckGuests();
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
}
