import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { AppCommands } from './app-commands';
import { AppMessage } from './app-message';
import type { AppBridgeOptions, HubReady, LoginState, Told } from './app-shapes';
import { pressAsk } from './ask/ask-press';
import type { TalkView } from './ask/hub-talk';
import type { BuddyView } from './buddy/buddy';
import { type BuddyChoice, readChoice } from './buddy/buddy-prefs';
import type { BookCommand } from './command-book';
import { confirmText } from './confirm-text';
import type { DeskMark } from './desktop/desk-aim';
import type { OsPerm } from './desktop/desk-permit';
import type { UndoItem } from './files/file-undo';
import { pressGithub } from './github/github-press';
import type { HandoffAnswer, HandoffQuestion } from './handoff/handoff-consent';
import type { Confirm, ConfirmAnswer, ConfirmQuestion } from './hands';
import type { HubStatus } from './hub-status';
import type { LiveFrame } from './live/live-cast';
import type { RunView, TodayItem } from './run-board';
import type { SessionsScreen } from './sessions/session-auto';
import type { SkipView } from './sessions/session-skip';
import type { SetupView } from './setup/open-models';
import { readStep } from './setup/setup-step';
import type { ShareView } from './share/session-share';
import type { FenceState } from './shell/fence';
import type { ProcInfo } from './shell/shell-procs';
import { StatusLines } from './status-lines';
import type { WatchView } from './watch/reply-watches';

// 앱 화면(apps/hub/app)과 core 사이 (docs/허브.md 8d장). 메시지는 JSON 한 줄씩이고 통로는 둘이다:
// 배포판은 Tauri가 core를 옆 프로세스로 띄워 표준 입출력으로, 개발은 `preview`가 127.0.0.1의 작은 서버로 (AppPreview).
//   core → 앱: status · grants · run · today · confirm · confirmDone · login{state, site, error} · procs{items} · undos{items} ·
//             osPerm{accessibility, events, screen}(macOS, H4b) · fence{on, why}(빌드 · 테스트 격리, 8f-2장) · sessions{tools, recent, busy, last, auto}(T6 · B1) ·
//             ready{desktop, l2}(준비 카드, T4) · talk{chatId, state, lines, error, message, live{doing, text}}(O.D의 대화, T7) · job(화면에 연 작업, talk과 같은 모양) · jobPlace{folder, copy}(5d-2) · jobShip(커밋 · 올리기 · PR, 5d-4) · github{account, repos, home, get}(프로젝트 추가, 5d-7) · engines · rivals(후보 견주기, 5t) · options{chatId, old, got}(고를 수 있는 모델, 5d-9) · photo{id, output, why}(올린 사진, 5d-9) · works{items, loaded, error}(작업 목록) · todos{items, busy, dropped, error}(할 일 카드, 8q장) · held{items}(멈춰 둔 보내기) · autos{can, items, busy, error}(자동화) · startup{on, can, error}(8r장) · connects{can, canAdd, services, sites, picks, kinds, shelf, asked, found, busy, error}(연결, MCP.md 13장) · walks{now, items, see, error}(메뉴 알아보기, 8n-9장) ·
//             commands{items[{name, summary, hands}]}(할 수 있는 일, T8c) · preview{on, skipped}(미리 보기 모드, H4h) ·
//             share{on, tools, past, waiting, error, last, book{counts, items, error}}(지난 세션 붙이기, F1 · F3)
//             handoff{on, tools, missing, busy, error}(쓰던 도구에서 Moda에게 맡기기, A2. confirm의 today는 오늘은 묻지 않기를 보일까) · mask{on, error}(Claude Code 비밀값 가리기) · direct{on, busy, tools, error, items}(직접 연 세션, 5p-3) · overlaps{items}(같은 파일을 고치는 세션, 5p-6) · page{on, state, offer?}(Chrome 직접 연결, 8n장. offer는 켜기를 권할 대화) ·
//             skip{folders, seen}(모으지 않을 폴더) · claude{on, error, cli, version, installError, installLine, signin, check, first}(처음 준비 · 내 Claude 로그인) ·
//             buddy{mood, title, doing, thought, more, moda, outside, chatId}(따라다니는 O.D, mood가 null이면 숨김, idle은 쉬는 모습) · buddyPrefs{show, thoughts, stay, bar}(bar는 빠른 입력의 단축키, 5p-5) · asks{items}(최근에 시킨 말) · keys{ok, bar}(단축키를 잡았나, 껍데기가) · aside{on, id}(누르기 전에 비키기, V2)
//             watches{items[{id, app, partner, state, reason, replies, max, until, draft}]}(답장 지켜보기, V5b) · answerReady(새 답이 기다린다: 창을 띄운다) · teach{now, items, shown, error}(한 번 보여 주기, 8r-2장) · teachReady(다 봤다: 창을 띄운다)
//             seatAt{box}(지금 일하는 창의 자리, null이면 끝남. 껍데기의 O.D가 간다) · workAt{box, behind}(지금 다루는 창. 껍데기가 그 모니터에 테두리를 두른다) ·
//             grants{grants, waits, shares, asks} · grantAsk(웹에서 새 권한을 줬다: 창을 띄운다, 5z-4)
//   앱 → core: answer{id, ok, text?} · watchOff{id}(V5b) · confirm{id, ok, today?} · handoff{tools}(A2) · mask{on}(비밀값 가리기) · direct{on}(5p-3) · overlapOk{id}(5p-6) · page{on}(Chrome 직접 연결. on이 null이면 지금 연결) · pause{paused} · grantOff{grantId} · grantAnswer{grantId, ok}(5z-4) · stop{scriptId} · watch{open} · quit · login{site} · logout ·
//             procStop{procId} · undo{id} · osPermAsk(macOS 권한 켜기, H4b) · osPermReset(권한 다시 맞추기) · osPermOpen{pane} · sessionsScan · sessionsImport(T6) · sessionsAuto{on, from?, tools?}(B1) ·
//             ask{text, redirect?, photos?}(8000자까지, redirect는 H4h) · photo{do: part · drop, id, n, last, name, data}(붙인 사진의 조각, 5d-9) · askNew(T7) · works{open} · workStop{chatId}(작업 목록) · job{do: open · send · look · folder · engines · options · rivals · pick, …}(5d-2 · 5t, job-press.ts) · github{do, …}(프로젝트 추가, github-press.ts) · todo{do, id, version, folder?}(할 일 카드) · held{do: send · open · skip, id} · auto{do: run · on · off, id, version} · startup{on}(8r장, auto-press.ts) · teach{do: start · done · quit · drop · flip, name?, id?, n?, to?}(teach-press.ts) · connect{do: open · close · find · site · drop · web, …}(연결, connect-press.ts) · halt{reason?}(멈춤 단축키 · 트레이, H4h) · preview{on}(H4h) · share{tools}(붙일 도구, 비면 끄기, F1) ·
//             shareMark{planId, sessionId, n, mark}(붙인 회차가 안 맞음 misfit · 그 세션은 보내지 않기 withhold, F3) ·
//             skipLook(고를 폴더 찾기) · skipFolder{path, on} · claudeLogin{token|null}(O5a) · setup{do, code?}(처음 준비) ·
//             asideDone{id}(비켰음, 껍데기가) · buddyHide · buddyPrefs{show?, thoughts?, stay?, bar?} · web{chatId?}(웹에서 보기, V2. 답은 web{url}) · typing(O.D 대화창에 쓰는 중, 글은 싣지 않는다)
// 되돌리기(H3b)는 이 화면에서만: 서버 · 웹에는 길이 없다
// 로그인(H1b): 열쇠가 없으면 core는 꺼지지 않고 login{state: 'needed'}로 기다린다. 앱이 login{site}를 보내면 브라우저로 승인받는다
// 확인은 그 컴퓨터 화면에서 사람이 누른 것만 받는다. 답이 없으면 시간이 지나 막는다 (원칙 7)

type Message = Readonly<Record<string, unknown>> & { readonly type: string };
type Sink = (line: string) => void;

export class AppBridge implements Confirm {
  static readonly CONFIRM_MS = 60_000;
  /** 새로 붙은 화면에 다시 보낼 마지막 상태 (status · grants · run · today) */
  private readonly latest = new Map<string, Message>();
  private readonly open = new Map<
    string,
    { msg: Message; done: (ok: ConfirmAnswer, today: boolean) => void }
  >();
  private readonly sinks = new Set<Sink>();
  /** 껍데기(Tauri)가 붙어 있나. 개발 화면(preview)에는 비킬 창이 없다 */
  private shell = false;
  private asides = 0;
  /** 사람이 O.D 대화창에 마지막으로 글자를 친 때. 글은 오지 않는다 */
  private typedAt = 0;
  private readonly lines = new StatusLines();
  private readonly waiting = new Map<number, (done: boolean) => void>();

  constructor(private readonly options: AppBridgeOptions = {}) {}

  /** 화면 하나를 붙인다: 지금 상태를 먼저 보내고 그 뒤로 바뀌는 것을. 돌려준 함수로 뗀다 */
  attach(sink: Sink): () => void {
    this.replay(sink);
    this.sinks.add(sink);
    return () => this.sinks.delete(sink);
  }

  /**
   * 표준 입출력 통로 (Tauri). 앱 화면은 새로 그려질 때마다 hello를 보내 지금 상태를 다시 받는다 (H1b).
   * core가 뜨기 전에 화면이 보낸 것은 사라지므로, 뜨면(다시 떠도) up으로 알려 보고 있는 것을 다시 청하게 한다
   */
  stdio(input: NodeJS.ReadableStream, output: NodeJS.WritableStream, commands: AppCommands): void {
    const sink: Sink = (line) => output.write(line);
    sink(AppBridge.line({ type: 'up' }));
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
    for (const msg of StatusLines.of(s, web)) this.post(msg);
    if (this.lines.fresh(s.waits)) this.callUp();
  }

  /** 사람의 브라우저로 열 주소 (5f): 한 번만 보낸다 */
  webAt(url: string): void {
    this.send({ type: 'web', url });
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

  skip(view: SkipView): void {
    this.post({ type: 'skip', ...view });
  }

  /** 처음 준비: Claude Code의 설치 · 로그인. 토큰은 싣지 않는다 */
  claude(view: SetupView): void {
    this.post({ type: 'claude', ...view });
  }

  /** 지난 세션 붙이기 (F1). 이 앱에 러너가 실려 있을 때만 보낸다 */
  share(view: ShareView): void {
    this.post({ type: 'share', ...view });
  }

  /** 모습 하나를 그대로: Moda 일의 목록 · 할 일 카드(8q장) · 쓰던 도구에서 맡기기(A2) · Claude Code 비밀값 가리기 · Chrome 직접 연결(8n장) */
  tell<T extends keyof Told>(type: T, view: Told[T]): void {
    this.post({ type, ...view });
  }

  /** 개발 서버의 화면 한 장 (5d-10장). 지나가는 것이라 남기지 않는다 */
  frame(frame: LiveFrame): void {
    this.send({ type: 'liveShot', ...frame });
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

  /** 사람이 O.D 대화창에 막 쓰고 있나 (글자를 친 지 ms가 안 됐나) */
  typing(ms: number): boolean {
    return Date.now() - this.typedAt < ms;
  }

  private cleared(id: number, ok: boolean): void {
    const resolve = this.waiting.get(id);
    this.waiting.delete(id);
    resolve?.(ok);
  }

  osPerm(perm: OsPerm): void {
    this.post({ type: 'osPerm', ...perm });
  }

  fence(state: FenceState): void {
    this.post({ type: 'fence', ...state });
  }

  get waitMs(): number {
    return this.options.confirmMs ?? AppBridge.CONFIRM_MS;
  }

  async ask(q: ConfirmQuestion): Promise<ConfirmAnswer> {
    const shot = await this.shot();
    return (await this.raise({ ...confirmText(q), shot }, this.waitMs)).ok;
  }

  /** 사람의 도구가 Moda에게 맡기려고 할 때 (A2). 화면은 찍지 않는다: 지금 화면과 상관없는 일이다 */
  async askHandoff(q: HandoffQuestion, ms: number): Promise<HandoffAnswer> {
    const { ok, today } = await this.raise({ ...q, shot: null }, ms);
    if (ok === true) return today ? 'today' : 'once';
    return ok === false ? 'no' : ok;
  }

  /** 답장을 지켜봐도 되는지 (V5b) */
  async askWatch(q: Pick<HandoffQuestion, 'title' | 'fields'>, ms: number): Promise<ConfirmAnswer> {
    return (await this.raise({ ...q, shot: null }, ms)).ok;
  }

  watches(items: readonly WatchView[]): void {
    this.post({ type: 'watches', items });
  }

  /** 이 컴퓨터의 허용을 기다린다: 창을 띄운다 */
  callUp(): void {
    this.send({ type: 'grantAsk' });
  }

  answerReady(type: 'answerReady' | 'teachReady' = 'answerReady'): void {
    this.send({ type });
  }

  private raise(body: object, ms: number): Promise<{ ok: ConfirmAnswer; today: boolean }> {
    const id = randomUUID();
    const deadline = new Date(Date.now() + ms).toISOString();
    const msg: Message = { type: 'confirm', id, ...body, seconds: ms / 1000, deadline };
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(id, 'timeout'), ms);
      this.open.set(id, {
        msg,
        done: (ok, today) => {
          clearTimeout(timer);
          resolve({ ok, today });
        },
      });
      this.send(msg);
    });
  }

  /** 앱 화면이 보낸 한 줄. 모양이 틀리면 버린다 */
  receive(line: string, commands: AppCommands): void {
    const got = AppMessage.read(line);
    if (!got) return;
    const { msg, str, bool } = got;
    const id = str('id');
    const [grantId, scriptId] = [str('grantId'), str('scriptId')];
    const paused = bool('paused');
    const open = bool('open');
    const site = str('site');
    const procId = str('procId');
    const on = bool('on');
    if (msg.type === 'confirm' && id) this.settle(id, msg.ok === true, msg.today === true);
    const ok = bool('ok');
    // 넘치는 글은 잘라 보내지 않는다
    if (msg.type === 'answer' && id && ok !== null && (str('text') ?? '').length <= 1000)
      commands.answer(id, ok, ok ? str('text') : null);
    if (msg.type === 'watchOff' && id) commands.watchOff(id);
    if (msg.type === 'pause' && paused !== null) commands.pause(paused);
    if (msg.type === 'grantOff' && grantId) commands.grantOff(grantId);
    if (msg.type === 'grantAnswer' && grantId && ok !== null) commands.grantAnswer(grantId, ok);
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
    const { tools } = got;
    if (msg.type === 'sessionsAuto' && on !== null) {
      const from = msg.from === 'now' || msg.from === 'all' ? msg.from : null;
      commands.sessionsAuto(on, from, tools);
    }
    if (msg.type === 'skipLook') commands.skipLook();
    const path = str('path');
    if (msg.type === 'skipFolder' && path && on !== null) commands.skipFolder(path, on);
    const token = str('token');
    if (msg.type === 'claudeLogin' && (token || msg.token === null)) commands.claudeLogin(token);
    if (msg.type === 'setup') commands.setup(readStep(msg));
    if (msg.type === 'share' && tools) commands.share(tools);
    if (msg.type === 'handoff' && tools) commands.handoff(tools);
    if (msg.type === 'mask' && on !== null) commands.mask(on);
    if (msg.type === 'direct' && on !== null) commands.direct(on);
    if (msg.type === 'overlapOk' && id) commands.overlapOk(id);
    if (msg.type === 'page') commands.page(on);
    if (msg.type === 'seat') commands.seat(str('side'));
    if (msg.type === 'sheetOff' && id) commands.sheetOff(id);
    if (msg.type === 'labelOff' && id) commands.labelOff(id);
    if (msg.type === 'mapOff' && id) commands.mapOff(id);
    if (msg.type === 'siteApiOff' && id) commands.siteApiOff(id);
    if (msg.type === 'siteFlow' && id) commands.siteFlow(id, on);
    const [planId, sessionId] = [str('planId'), str('sessionId')];
    const n = typeof msg.n === 'number' && Number.isInteger(msg.n) && msg.n > 0 ? msg.n : null;
    const mark = msg.mark === 'misfit' || msg.mark === 'withhold' ? msg.mark : null;
    if (msg.type === 'shareMark' && planId && sessionId && n && mark)
      commands.shareMark({ planId, sessionId, n, mark });
    if (msg.type === 'halt') commands.halt(msg.reason === 'tray' ? 'tray' : 'hotkey');
    if (msg.type === 'preview' && on !== null) commands.preview(on);
    if (msg.type === 'web') commands.web(got.uuid('chatId'));
    pressAsk(got, commands);
    if (msg.type === 'github') pressGithub(got, commands);
    if (msg.type === 'asideDone' && typeof msg.id === 'number') this.cleared(msg.id, true);
    if (msg.type === 'buddyHide') commands.buddyHide();
    if (msg.type === 'buddyPrefs') commands.buddyPrefs(readChoice(msg));
    if (msg.type === 'typing') this.typedAt = Date.now();
  }

  private settle(id: string, ok: ConfirmAnswer, today = false): void {
    const pending = this.open.get(id);
    if (!pending) return;
    this.open.delete(id);
    pending.done(ok, today);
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
