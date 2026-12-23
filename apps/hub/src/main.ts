import { createHash } from 'node:crypto';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { PushedFiles, SessionFiles } from '@moida/transcript';
import pkg from '../package.json';
import { AppBridge, type AppCommands, type HubReady } from './app-bridge';
import { AppModa } from './app-moda';
import { AppPreview } from './app-preview';
import { HubTalk } from './ask/hub-talk';
import { openBuddy } from './buddy/open-buddy';
import { ConsoleEntry } from './console-entry';
import { AsideDesk } from './desktop/desk-aside';
import { ClaudeEyes } from './desktop/desk-eyes';
import { DeskPermit } from './desktop/desk-permit';
import { DesktopHand } from './desktop/desktop-hand';
import { FileUndo } from './files/file-undo';
import { FilesHand } from './files/files-hand';
import { Hands } from './hands';
import { HubBooks } from './hub-books';
import { HubLink } from './hub-link';
import { HubLogin } from './hub-login';
import { ClaudeL2, type L2, NO_L2 } from './l2';
import { PreviewMode } from './preview-mode';
import { RunBoard } from './run-board';
import { PreferLocalL2, ServerL2 } from './server-l2';
import { HubMcp } from './sessions/hub-mcp';
import { SessionAuto, type SessionsScreen } from './sessions/session-auto';
import { SessionImport } from './sessions/session-import';
import { openShare } from './share/open-share';
import { ShellHand } from './shell/shell-hand';
import { HubTransfers } from './transfers';
import { Workspaces } from './workspace/workspaces';

// 허브 core의 시작점. 허브 앱(Tauri, apps/hub/tauri)이 옆 프로세스로 띄운다 (H1b).
//   login <서버 주소>: 브라우저로 허브 기기를 승인받아 열쇠 파일에 둔다 (scope hub, 터미널용)
//   (인자 없음): 열쇠 파일로 서버에 붙는다. 앱 화면과는 표준 입출력으로 (AppBridge).
//     열쇠가 없으면 꺼지지 않고 앱 화면의 로그인(login{site})을 기다린다
//   preview: 위와 같이 붙고, 앱 화면을 127.0.0.1의 개발용 서버로 연다 (Tauri 없이, AppPreview)
// 환경 변수: MOIDA_HUB_HOME (열쇠 파일의 폴더, 기본 ~/.moida) · MOIDA_HUB_NAME (없으면 컴퓨터 이름)
//   MOIDA_HUB_L2 (claude 모델 이름, 기본 haiku, off면 L2 없이 exact 단계만)
//   개발용: MOIDA_HUB_SERVER · MOIDA_HUB_TOKEN을 주면 열쇠 파일 대신 그 토큰으로
//   MOIDA_HUB_BROWSER (브라우저 실행 파일, 없으면 Chrome → Edge를 찾는다)
//   MOIDA_HUB_DESK (데스크톱 손가락 실행 파일, 없으면 함께 실은 것 → 개발 빌드)
// 손: 브라우저(H2, 브라우저가 있을 때) · 파일 · 셸(H3) · 데스크톱(H4a, Windows에서 손가락이 있을 때)
// 파일 올리기 · 받기는 HTTP로 (H3b, HubTransfers). 오래 도는 명령은 앱을 끄면 모두 끈다
// 명령 책 (T8c): 서버가 이 허브에 맞는 것만 내려보내고 commands-<서버 · 기기>.json에 둔다. 앱은 할 수 있는 일로 보인다
// 세션 가져오기 (T6): 이 컴퓨터의 Claude Code · Codex 세션을 앱의 세션 탭에서 사람이 누르면 서버로 (SessionImport)
// 앱 안의 Moda (M2): 로그인하면 함께 실은 러너를 띄워 이 컴퓨터를 대상으로 한 대화를 이 컴퓨터의 AI CLI로 한다 (ModaRunner).
// 지난 세션 붙이기 (F1, docs/세션.md 11장): 켜 두면 사람의 Claude Code · Codex 첫 질문에 지난 세션을 붙인다 (SessionShare)
//   MOIDA_HUB_MODA=off면 띄우지 않는다 (그 대화는 서버의 Moda가 한다)

const name = (process.env.MOIDA_HUB_NAME ?? hostname()).slice(0, 80);
const hubHome = process.env.MOIDA_HUB_HOME ?? join(homedir(), '.moida');
const login = new HubLogin(join(hubHome, 'hub.json'));

if (process.argv[2] === 'login') {
  const site = process.argv[3];
  if (!site) {
    console.error('서버 주소를 적어 주세요: login https://…');
    process.exit(2);
  }
  login
    .login(site, name, (line) => console.error(line))
    .then(
      (c) => {
        console.error(`${c.site}에 허브 "${c.device}"로 연결했어요`);
        process.exit(0);
      },
      (error: Error) => {
        console.error(error.message);
        process.exit(1);
      },
    );
} else {
  run(process.argv[2] === 'preview');
}

function run(preview: boolean): void {
  const model = process.env.MOIDA_HUB_L2 ?? 'haiku';
  let link: HubLink | null = null;
  let server: string | null = null;
  let loggingIn = false;
  let token: (() => Promise<string>) | null = null;
  const moda = new AppModa((body) => (body === null ? od.buddy.clear() : od.buddy.heard(body)));
  const undo = new FileUndo();
  void undo.prune();
  const transfers = new HubTransfers(
    () => server,
    () => (token ? token() : Promise.reject(new Error('로그인 전이에요'))),
  );
  // 명령 책 (T8c): 서버가 이 허브에 맞는 것만 내려보내고 commands-<서버 · 기기>.json에 둔다. 앱은 할 수 있는 일로 보인다
  // 세션 가져오기 (T6): 보낸 자리는 서버 · 허브 기기마다 따로 기억한다 (다른 서버 · 다시 로그인하면 처음부터)
  let pushed: PushedFiles | null = null;
  const mcp = new HubMcp(
    () => server,
    () => (token ? token() : Promise.reject(new Error('로그인 전이에요'))),
  );
  // 세션 탭은 앱 화면과 서버(웹의 컴퓨터 칸, L1) 둘에
  const showSessions = (screen: SessionsScreen): void => {
    bridge.sessions(screen);
    link?.sessionsState(screen);
  };
  const sessions = new SessionImport(
    new SessionFiles(),
    () => pushed,
    mcp,
    (view) => showSessions({ ...view, auto: auto.view() }),
  );
  // 세션 저절로 모으기 (B1): 켜 두면 붙어 있는 동안 5분마다 바뀐 세션만 (설정은 이 컴퓨터에 하나)
  const auto = new SessionAuto(
    join(hubHome, 'hub-sessions-auto.json'),
    sessions,
    () => token !== null && pushed !== null,
    () => showSessions({ ...sessions.view(), auto: auto.view() }),
    join(hubHome, 'sessions-pushed.json'),
  );
  // 지난 세션 붙이기 (F1): 고르기는 앱 안의 러너가 하므로 러너가 없는 빌드에는 없다
  const share = moda.files
    ? openShare(
        hubHome,
        () => auto.flush(),
        (ask) => moda.context(ask),
        (view) => bridge.share(view),
      )
    : null;
  // 앱에서 Moda에게 바로 맡기기 (T7): 이 컴퓨터를 대상으로 한 대화를 열고 소식을 길게 기다려 받는다
  const talk = new HubTalk(
    mcp,
    () => token !== null,
    (view) => bridge.talk(view),
  );
  // 앱에서 웹 콘솔을 로그인한 채로 (5f): 입장권 주소를 만들어 앱 창에
  let hubId: string | null = null;
  const entry = new ConsoleEntry(
    () => server,
    () => (token ? token() : Promise.reject(new Error('로그인 전이에요'))),
    () => hubId,
  );
  const shell = new ShellHand();
  // 저장소의 사본 (O2, 5n): 새 사본이 준비되면 러너가 일할 폴더도 늘린다
  const workspaces = new Workspaces(hubHome, undo, () => {
    const now = link?.status;
    if (now) moda.useFolders(workspaces.folders(now.paused, now.grants));
  });
  // 데스크톱 손가락: Windows(H4a) · macOS(H4b)
  const desk = AsideDesk.open((on, ms) => bridge.aside(on, ms));
  // 누를 곳 표시(H4g)는 앱 창이 그린다. bridge는 아래에서 만들어지고 표시는 일할 때만 오니 늦게 묶는다
  // 화면의 흐름을 보고 다루는 모델 (V1): 빠른 모델이 두 번 막히면 sonnet. 이 컴퓨터의 claude가 있을 때만
  const eyes = new ClaudeEyes([model, 'sonnet'], () => local?.ready === true);
  const desktop = desk ? new DesktopHand(desk, undefined, (m) => bridge.mark(m), eyes) : null;
  const hands = new Hands([
    new FilesHand(undefined, undo, undefined, transfers),
    shell,
    ...(desktop ? [desktop] : []),
  ]);
  // 배경 창 모드 (5i): 사람이 쓰는 중인지 15초마다 보고, 바뀌면 서버에 (Moda가 hub_list의 inUse로 본다)
  if (desktop)
    setInterval(() => {
      void desktop.quiet.humanIdle().then((s) => s !== null && link?.noteIdle(s));
    }, 15_000).unref();
  const bridge: AppBridge = new AppBridge({
    thumb: () => hands.thumb(),
    web: (id) => `${(server ?? '').replace(/\/+$/, '')}/admin?pc=${id}`,
  });
  // 따라다니는 O.D (V2, 5p): 지금 하는 일 · 생각 · 답을 기다리는 세션
  const od = openBuddy(hubHome, mcp, bridge);
  const previewMode = new PreviewMode((on, skipped) => bridge.preview(on, skipped));
  previewMode.set(false);
  const board = new RunBoard({
    thumb: () => hands.thumb(),
    changed: (what) => (what === 'run' ? od.ran(board.run) : bridge.today(board.today)),
  });
  // 오래 도는 명령 · 되돌리기 목록 (H3b): 바뀌면 앱 화면과 서버에
  shell.procs.onChange(() => {
    bridge.procs(shell.procs.list());
    link?.procsChanged();
  });
  // macOS 권한 (H4b): 지금 모습만 알리고, 묻는 창은 앱에서 사람이 누를 때만
  const permit =
    desk && process.platform === 'darwin' ? new DeskPermit(desk, (p) => bridge.osPerm(p)) : null;
  void permit?.check();
  const undos = () => void undo.list().then((items) => bridge.undos(items));
  undo.onChange(undos);
  undos();
  const putAway = () => {
    shell.procs.stopAll();
    workspaces.quit();
    desk?.close();
  };
  process.on('exit', putAway);
  // 빠른 모델 (T2 2026-12-18): 이 컴퓨터의 claude가 있으면 그것, 없으면 서버 러너가 대신 푼다
  // 준비 카드 (T4): 연결 · 빠른 모델이 바뀔 때마다 앱 화면에
  const ready = (): void => {
    const where: HubReady['l2'] = local?.ready ? 'local' : serverL2.ready ? 'server' : 'none';
    bridge.ready({ desktop: desk !== null, l2: where });
  };
  const local =
    model === 'off'
      ? null
      : new ClaudeL2(model, 'claude', () => {
          link?.l2Changed();
          ready();
        });
  local?.start();
  const serverL2 = new ServerL2();
  const l2: L2 = local ? new PreferLocalL2(local, serverL2) : NO_L2;
  ready();

  const os =
    process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux';
  /** 서버에 붙는다 (열쇠 파일이나 개발용 토큰으로) */
  const start = (site: string, key: string | (() => Promise<string>)): void => {
    link?.close();
    server = site;
    token = typeof key === 'string' ? () => Promise.resolve(key) : key;
    const device = typeof key === 'string' ? 'dev' : (login.read()?.device ?? 'hub');
    const mark = createHash('sha256').update(`${site}\0${device}`).digest('hex').slice(0, 12);
    pushed = new PushedFiles(hubHome, `hub-sessions-${mark}.json`);
    sessions.scan();
    auto.kick();
    const books = new HubBooks(hubHome, mark, (commands) => bridge.commands(commands));
    desktop?.whole.notes.use(books.notes);
    link = new HubLink({
      server: site,
      token: key,
      identity: { name, os, arch: process.arch, appVersion: pkg.version },
      hands,
      l2,
      confirm: bridge,
      onStatus: (status) => {
        hubId = status.hubId;
        bridge.status(status);
        moda.useFolders(workspaces.folders(status.paused, status.grants));
        ready();
      },
      observer: board,
      procs: shell.procs,
      onL2Answer: (re, body) => serverL2.answered(re, body),
      books,
      workspaces,
      preview: previewMode,
      sessions: {
        set: (on, from, tools) => auto.set(on, from, tools),
        importNow: () => void sessions.run().catch(() => sessions.scan()),
      },
    });
    serverL2.attach(link);
    bridge.login('done', site);
    share?.attach(site, device);
    link.sessionsState({ ...sessions.view(), auto: auto.view() });
    link.connect();
    moda.start(site, token, link.local);
  };
  const commands: AppCommands = {
    pause: (paused) => link?.pause(paused),
    grantOff: (grantId) => link?.grantOff(grantId),
    stop: (scriptId) => link?.stopRun(scriptId),
    watch: (open) => board.watch(open),
    quit: () => {
      share?.halt();
      moda.stop();
      permit?.stop();
      putAway();
      link?.close();
      local?.stop();
      setTimeout(() => process.exit(0), 200);
    },
    login: (site) => {
      if (loggingIn) return;
      loggingIn = true;
      bridge.login('waiting', site);
      login
        .login(site, name, (line) => console.error(line))
        .then(
          (c) => start(c.site, () => login.token()),
          (error: Error) => bridge.login('needed', null, error.message),
        )
        .finally(() => {
          loggingIn = false;
        });
    },
    logout: () => {
      share?.forget();
      moda.stop();
      link?.close();
      link = null;
      server = null;
      token = null;
      pushed = null;
      auto.halt();
      talk.stop();
      login.forget();
      bridge.login('needed');
    },
    procStop: (procId) => {
      try {
        shell.procs.stop(procId);
      } catch {}
    },
    undo: (id) => void undo.restore(id).catch(() => undos()),
    osPermAsk: () => void permit?.ask(),
    osPermReset: () => void permit?.reset(),
    osPermOpen: (pane) => permit?.open(pane),
    sessionsScan: () => void sessions.scan(),
    sessionsImport: () => void sessions.run().catch(() => sessions.scan()),
    sessionsAuto: (on, from, tools) => auto.set(on, from, tools),
    share: (tools) => void share?.set(tools),
    shareMark: (at) => void share?.mark(at),
    ask: (text, redirect) => void talk.send(text, redirect),
    // 멈춤 단축키 (H4h): 스크립트 · 오래 도는 명령을 멈추고 서버에 알린다 (서버는 이 컴퓨터를 향한 대화의 차례를 멈춘다)
    halt: (reason) => {
      link?.halt(reason);
      shell.procs.stopAll();
      workspaces.halt();
      od.buddy.halted();
    },
    preview: (on) => previewMode.set(on),
    askNew: () => talk.reset(),
    ...od.commands,
    console: (chatId) => {
      od.buddy.opened(chatId);
      void entry.url(chatId).then((url) => {
        if (url) bridge.consoleAt(url);
      });
    },
  };
  if (preview) {
    const app = new AppPreview(bridge, commands);
    void app.listen(Number(process.env.MOIDA_HUB_PREVIEW_PORT ?? 0)).then((url) => {
      console.error(`앱 화면: ${url}`);
    });
  } else {
    bridge.stdio(process.stdin, process.stdout, commands);
  }
  const saved = login.read();
  const devServer = process.env.MOIDA_HUB_SERVER;
  const devToken = process.env.MOIDA_HUB_TOKEN;
  if (devServer && devToken) start(devServer, devToken);
  else if (saved) start(saved.site, () => login.token());
  else bridge.login('needed');
}
