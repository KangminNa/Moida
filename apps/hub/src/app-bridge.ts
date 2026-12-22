import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { Tool } from '@moida/transcript';
import type { TalkView } from './ask/hub-talk';
import type { BuddyView } from './buddy/buddy';
import type { BuddyChoice } from './buddy/buddy-prefs';
import type { BookCommand } from './command-book';
import type { DeskMark } from './desktop/desk-aim';
import type { OsPerm } from './desktop/desk-permit';
import type { UndoItem } from './files/file-undo';
import type { Confirm, ConfirmAnswer, ConfirmQuestion } from './hands';
import type { HubStatus } from './hub-link';
import type { RunView, TodayItem } from './run-board';
import type { SessionsScreen } from './sessions/session-auto';
import type { ShareView } from './share/session-share';
import type { ShareMark } from './share/share-book';
import type { ProcInfo } from './shell/shell-procs';

// 앱 화면(apps/hub/app)과 core 사이 (docs/허브.md 8d장). 메시지는 JSON 한 줄씩이고 통로는 둘이다:
// 배포판은 Tauri가 core를 옆 프로세스로 띄워 표준 입출력으로, 개발은 `preview`가 127.0.0.1의 작은 서버로 (AppPreview).
//   core → 앱: status · grants · run · today · confirm · confirmDone · login{state, site, error} · procs{items} · undos{items} ·
//             osPerm{accessibility, events, screen}(macOS, H4b) · sessions{tools, recent, busy, last, auto}(T6 · B1) ·
//             ready{desktop, l2}(준비 카드, T4) · talk{chatId, state, lines, error, message}(Moda에게 맡기기, T7) ·
//             commands{items[{name, summary, hands}]}(할 수 있는 일, T8c) · preview{on, skipped}(미리 보기 모드, H4h) ·
//             share{on, tools, past, waiting, error, last, book{counts, items, error}}(지난 세션 붙이기, F1 · F3)
//             buddy{mood, title, doing, thought, more, chatId}(따라다니는 O.D, mood가 null이면 숨김) · buddyPrefs{show, thoughts} · aside{on, id}(누르기 전에 비키기, V2)
//   앱 → core: confirm{id, ok} · pause{paused} · grantOff{grantId} · stop{scriptId} · watch{open} · quit · login{site} · logout ·
//             procStop{procId} · undo{id} · osPermAsk(macOS 권한 켜기, H4b) · osPermReset(권한 다시 맞추기) · osPermOpen{pane} · sessionsScan · sessionsImport(T6) · sessionsAuto{on, from?, tools?}(B1) ·
//             ask{text, redirect?}(1000자까지, redirect는 H4h) · askNew(T7) · halt{reason?}(멈춤 단축키 · 트레이, H4h) · preview{on}(H4h) · share{tools}(붙일 도구, 비면 끄기, F1) ·
//             shareMark{planId, sessionId, n, mark}(붙인 회차가 안 맞음 misfit · 그 세션은 보내지 않기 withhold, F3) ·
//             asideDone{id}(비켰음, 껍데기가) · buddyHide · buddyPrefs{show?, thoughts?} · console{chatId?}(V2)
// 되돌리기(H3b)는 이 화면에서만: 서버 · 웹에는 길이 없다
// 로그인(H1b): 열쇠가 없으면 core는 꺼지지 않고 login{state: 'needed'}로 기다린다. 앱이 login{site}를 보내면 브라우저로 승인받는다
// 확인은 그 컴퓨터 화면에서 사람이 누른 것만 받는다. 답이 없으면 시간이 지나 막는다 (원칙 7)

export interface AppCommands {
  pause(paused: boolean): void;
  grantOff(grantId: string): void;
  stop(scriptId: string): void;
  watch(open: boolean): void;
  quit(): void;
  /** 서버 주소로 로그인 (브라우저로 승인, H1b) */
  login(site: string): void;
  /** 열쇠를 지우고 로그인 전으로 */
  logout(): void;
  /** 오래 도는 명령 하나 끄기 (H3b) */
  procStop(procId: string): void;
  /** 덮어쓰기 전 사본 하나를 되돌리기 (H3b) */
  undo(id: string): void;
  /** macOS 권한의 묻는 창 띄우기 (사람이 누를 때만, H4b) */
  osPermAsk(): void;
  /** 켰는데도 꺼짐일 때: 이 앱의 권한 기록을 지우고 다시 묻기 */
  osPermReset(): void;
  /** 시스템 설정의 손쉬운 사용 · 화면 기록 칸 열기 */
  osPermOpen(pane: 'accessibility' | 'screen'): void;
  /** 이 컴퓨터의 세션 파일을 다시 찾기 (T6) */
  sessionsScan(): void;
  /** 아직 보내지 않은 세션을 서버로 가져오기 (사람이 누를 때만, T6) */
  sessionsImport(): void;
  /** 세션 저절로 모으기 켜기 · 끄기 · 도구 고르기 (B1). from은 처음 켤 때 지금부터 · 전부 */
  sessionsAuto(on: boolean, from: 'now' | 'all' | null, tools: Tool[] | null): void;
  /** 지난 세션을 붙일 도구 고르기 (F1). 비면 끈다 */
  share(tools: Tool[]): void;
  /** 붙인 회차 고치기 (F3): 안 맞음 · 다시 보내지 않기. 되돌리기는 웹에서만 */
  shareMark(at: ShareMark): void;
  /** 입력창의 말을 Moda에게 (T7). 대화가 있으면 이어서, redirect면 하던 차례를 바꿔서 (H4h) */
  ask(text: string, redirect: boolean): void;
  /** 멈춤 단축키 · 트레이의 멈추기 (H4h): 이 컴퓨터의 스크립트 · 셸을 멈추고 서버에 알린다 */
  halt(reason: 'hotkey' | 'tray'): void;
  /** 미리 보기 모드 켜기 · 끄기 (H4h) */
  preview(on: boolean): void;
  /** 새 대화로 시작 (T7) */
  askNew(): void;
  /** 웹 콘솔을 로그인한 채로 열 주소를 만들어 달라 (5f). 답은 consoleAt. chatId면 그 세션을 연다 (V2) */
  console(chatId: string | null): void;
  /** O.D 숨기기: 지금 하는 일이 끝날 때까지 (V2) */
  buddyHide(): void;
  /** O.D 보이기 · 생각 보이기 (V2) */
  buddyPrefs(choice: Partial<BuddyChoice>): void;
}

/** 이 컴퓨터의 준비 (T4): 브라우저를 찾았나 · 데스크톱 손가락이 있나 · 빠른 모델은 어디서 (이 컴퓨터 · 서버 · 없음) */
export interface HubReady {
  readonly desktop: boolean;
  readonly l2: 'local' | 'server' | 'none';
}

/** 로그인 상태: 열쇠 없음 · 브라우저에서 승인 기다림 · 붙음 */
export type LoginState = 'needed' | 'waiting' | 'done';

export interface AppBridgeOptions {
  /** 확인 창에 실을 지금 화면 (Hands.thumb) */
  readonly thumb?: () => Promise<string | null>;
  /** 웹의 이 컴퓨터 화면 주소 (hubId가 있을 때) */
  readonly web?: (hubId: string) => string;
  readonly confirmMs?: number;
}

type Message = Readonly<Record<string, unknown>> & { readonly type: string };
type Sink = (line: string) => void;

export class AppBridge implements Confirm {
  static readonly CONFIRM_MS = 60_000;
  /** 새로 붙은 화면에 다시 보낼 마지막 상태 (status · grants · run · today) */
  private readonly latest = new Map<string, Message>();
  private readonly open = new Map<string, { msg: Message; done: (ok: ConfirmAnswer) => void }>();
  private readonly sinks = new Set<Sink>();
  /** 껍데기(Tauri)가 붙어 있나. 개발 화면(preview)에는 비킬 창이 없다 */
  private shell = false;
  private asides = 0;
  private readonly waiting = new Map<number, (done: boolean) => void>();

  constructor(private readonly options: AppBridgeOptions = {}) {}

  /** 화면 하나를 붙인다: 지금 상태를 먼저 보내고 그 뒤로 바뀌는 것을. 돌려준 함수로 뗀다 */
  attach(sink: Sink): () => void {
    this.replay(sink);
    this.sinks.add(sink);
    return () => this.sinks.delete(sink);
  }

  /** 표준 입출력 통로 (Tauri). 앱 화면은 새로 그려질 때마다 hello를 보내 지금 상태를 다시 받는다 (H1b) */
  stdio(input: NodeJS.ReadableStream, output: NodeJS.WritableStream, commands: AppCommands): void {
    const sink: Sink = (line) => output.write(line);
    this.attach(sink);
    this.shell = true;
    createInterface({ input }).on('line', (line) => {
      if (line.trim() === '{"type":"hello"}') this.replay(sink);
      else this.receive(line, commands);
    });
  }

  private replay(sink: Sink): void {
    for (const msg of this.latest.values()) sink(AppBridge.line(msg));
    for (const { msg } of this.open.values()) sink(AppBridge.line(msg));
  }

  status(s: HubStatus): void {
    const web = s.hubId && this.options.web ? this.options.web(s.hubId) : null;
    const on = (hand: string) => s.grants.some((g) => g.hand === hand && !g.localOff);
    this.post({
      type: 'status',
      name: s.name,
      connected: s.connected,
      paused: s.paused,
      refused: s.refused,
      hubId: s.hubId,
      web,
      hands: s.hands.map((hand) => ({ hand, on: on(hand) })),
    });
    this.post({ type: 'grants', grants: s.grants.map((g) => ({ ...g })) });
  }

  /** 웹 콘솔을 열 주소 (5f): 1회용 입장권이 든 주소라 기억하지 않고 한 번만 보낸다 */
  consoleAt(url: string): void {
    this.send({ type: 'console', url });
  }

  /** 로그인 상태 (H1b). site는 붙은 서버, error는 막 실패한 까닭 한 줄 */
  login(state: LoginState, site: string | null = null, error: string | null = null): void {
    this.post({ type: 'login', state, site, error: error?.slice(0, 200) ?? null });
  }

  run(run: RunView | null): void {
    this.post({ type: 'run', run });
  }

  /** 누를 곳 표시 (H4g): 지나가는 것이라 남기지 않는다 (다시 그려진 화면에 옛 표시가 뜨지 않게). null이면 끈다 */
  mark(mark: DeskMark): void {
    this.send(
      mark ? { type: 'mark', box: { ...mark.box }, label: mark.label } : { type: 'markOff' },
    );
  }

  today(items: readonly TodayItem[]): void {
    this.post({ type: 'today', items });
  }

  procs(items: readonly ProcInfo[]): void {
    this.post({ type: 'procs', items });
  }

  undos(items: readonly UndoItem[]): void {
    this.post({ type: 'undos', items });
  }

  ready(r: HubReady): void {
    this.post({ type: 'ready', ...r });
  }

  talk(view: TalkView): void {
    this.post({ type: 'talk', ...view });
  }

  sessions(view: SessionsScreen): void {
    this.post({ type: 'sessions', ...view });
  }

  /** 지난 세션 붙이기 (F1). 이 앱에 러너가 실려 있을 때만 보낸다 */
  share(view: ShareView): void {
    this.post({ type: 'share', ...view });
  }

  /** 할 수 있는 일 (명령 책의 이름 · 요약 · 손, T8c) */
  commands(items: readonly BookCommand[]): void {
    this.post({
      type: 'commands',
      items: items.map((c) => ({ name: c.name, summary: c.summary, hands: [...c.hands] })),
    });
  }

  /** 미리 보기 모드 (H4h). skipped는 켠 뒤 하지 않고 넘긴 쓰기 동작의 수 */
  preview(on: boolean, skipped: number): void {
    this.post({ type: 'preview', on, skipped });
  }

  /** 따라다니는 O.D가 보일 것 (V2) */
  buddy(view: BuddyView): void {
    this.post({ type: 'buddy', ...view });
  }

  buddyPrefs(choice: BuddyChoice): void {
    this.post({ type: 'buddyPrefs', ...choice });
  }

  /** 마우스를 받는 우리 창을 비키거나(on) 되돌린다. ms 안에 껍데기가 했다고 답하면 true. ms가 0이면 기다리지 않는다 */
  aside(on: boolean, ms: number): Promise<boolean> {
    if (!this.shell) return Promise.resolve(true);
    const id = ++this.asides;
    const done =
      ms === 0
        ? Promise.resolve(true)
        : new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => this.cleared(id, false), ms);
            this.waiting.set(id, (ok) => {
              clearTimeout(timer);
              resolve(ok);
            });
          });
    this.send({ type: 'aside', on, id });
    return done;
  }

  private cleared(id: number, ok: boolean): void {
    const resolve = this.waiting.get(id);
    this.waiting.delete(id);
    resolve?.(ok);
  }

  osPerm(perm: OsPerm): void {
    this.post({ type: 'osPerm', ...perm });
  }

  get waitMs(): number {
    return this.options.confirmMs ?? AppBridge.CONFIRM_MS;
  }

  async ask(q: ConfirmQuestion): Promise<ConfirmAnswer> {
    const id = randomUUID();
    const ms = this.options.confirmMs ?? AppBridge.CONFIRM_MS;
    const shot = await this.shot();
    const fields = [
      ...(q.target ? [{ label: '대상', value: q.target }] : []),
      { label: '일', value: q.goal.slice(0, 120) },
    ];
    const msg: Message = {
      type: 'confirm',
      id,
      title: q.what,
      fields,
      shot,
      deadline: new Date(Date.now() + ms).toISOString(),
    };
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(id, 'timeout'), ms);
      this.open.set(id, {
        msg,
        done: (ok) => {
          clearTimeout(timer);
          resolve(ok);
        },
      });
      this.send(msg);
    });
  }

  /** 앱 화면이 보낸 한 줄. 모양이 틀리면 버린다 */
  receive(line: string, commands: AppCommands): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof msg !== 'object' || msg === null) return;
    const str = (k: string) => (typeof msg[k] === 'string' ? (msg[k] as string) : null);
    const bool = (k: string) => (typeof msg[k] === 'boolean' ? (msg[k] as boolean) : null);
    const id = str('id');
    const grantId = str('grantId');
    const scriptId = str('scriptId');
    const paused = bool('paused');
    const open = bool('open');
    const site = str('site');
    const procId = str('procId');
    const on = bool('on');
    if (msg.type === 'confirm' && id) this.settle(id, msg.ok === true);
    if (msg.type === 'pause' && paused !== null) commands.pause(paused);
    if (msg.type === 'grantOff' && grantId) commands.grantOff(grantId);
    if (msg.type === 'stop' && scriptId) commands.stop(scriptId);
    if (msg.type === 'watch' && open !== null) commands.watch(open);
    if (msg.type === 'quit') commands.quit();
    if (msg.type === 'login' && site && /^https?:\/\//.test(site) && site.length <= 300)
      commands.login(site);
    if (msg.type === 'logout') commands.logout();
    if (msg.type === 'procStop' && procId) commands.procStop(procId);
    if (msg.type === 'undo' && id) commands.undo(id);
    if (msg.type === 'osPermAsk') commands.osPermAsk();
    if (msg.type === 'osPermReset') commands.osPermReset();
    const pane = str('pane');
    if (msg.type === 'osPermOpen' && (pane === 'accessibility' || pane === 'screen'))
      commands.osPermOpen(pane);
    if (msg.type === 'sessionsScan') commands.sessionsScan();
    if (msg.type === 'sessionsImport') commands.sessionsImport();
    const tools = Array.isArray(msg.tools)
      ? msg.tools.filter((t): t is Tool => t === 'claude_code' || t === 'codex')
      : null;
    if (msg.type === 'sessionsAuto' && on !== null) {
      const from = msg.from === 'now' || msg.from === 'all' ? msg.from : null;
      commands.sessionsAuto(on, from, tools);
    }
    if (msg.type === 'share' && tools) commands.share(tools);
    const planId = str('planId');
    const sessionId = str('sessionId');
    const n = typeof msg.n === 'number' && Number.isInteger(msg.n) && msg.n > 0 ? msg.n : null;
    const mark = msg.mark === 'misfit' || msg.mark === 'withhold' ? msg.mark : null;
    if (msg.type === 'shareMark' && planId && sessionId && n && mark)
      commands.shareMark({ planId, sessionId, n, mark });
    const text = str('text');
    if (msg.type === 'ask' && text) commands.ask(text, msg.redirect === true);
    if (msg.type === 'halt') commands.halt(msg.reason === 'tray' ? 'tray' : 'hotkey');
    if (msg.type === 'preview' && on !== null) commands.preview(on);
    if (msg.type === 'askNew') commands.askNew();
    const chatId = str('chatId');
    if (msg.type === 'console')
      commands.console(chatId && /^[0-9a-f-]{36}$/.test(chatId) ? chatId : null);
    if (msg.type === 'asideDone' && typeof msg.id === 'number') this.cleared(msg.id, true);
    if (msg.type === 'buddyHide') commands.buddyHide();
    const show = bool('show');
    const thoughts = bool('thoughts');
    if (msg.type === 'buddyPrefs')
      commands.buddyPrefs({
        ...(show === null ? {} : { show }),
        ...(thoughts === null ? {} : { thoughts }),
      });
  }

  private settle(id: string, ok: ConfirmAnswer): void {
    const pending = this.open.get(id);
    if (!pending) return;
    this.open.delete(id);
    pending.done(ok);
    this.send({ type: 'confirmDone', id, ok: ok === true });
  }

  private async shot(): Promise<string | null> {
    const thumb = this.options.thumb;
    if (!thumb) return null;
    const late = new Promise<null>((r) => setTimeout(() => r(null), 2000).unref?.());
    return Promise.race([thumb().catch(() => null), late]);
  }

  /** 마지막 상태로 기억하고 보낸다 */
  private post(msg: Message): void {
    this.latest.set(msg.type, msg);
    this.send(msg);
  }

  private send(msg: Message): void {
    const line = AppBridge.line(msg);
    for (const sink of this.sinks) sink(line);
  }

  private static line(msg: Message): string {
    return `${JSON.stringify(msg)}\n`;
  }
}
