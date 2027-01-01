import { createHash } from 'node:crypto';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { PushedFiles } from '@moida/transcript';
import pkg from '../package.json';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppModa } from './app-moda';
import { AppPreview } from './app-preview';
import { openAsk } from './ask/open-ask';
import { openAuto } from './auto/open-auto';
import { openBuddy } from './buddy/open-buddy';
import { AsideDesk } from './desktop/desk-aside';
import { DeskPermit } from './desktop/desk-permit';
import { openDesktop } from './desktop/open-desktop';
import { FileUndo } from './files/file-undo';
import { FilesHand } from './files/files-hand';
import { Hands } from './hands';
import { HubBooks } from './hub-books';
import { HubLink } from './hub-link';
import { HubLogin } from './hub-login';
import { loginCommand } from './login-command';
import { OwnClaude } from './own-claude';
import { OwnCodex } from './own-codex';
import { PreviewMode } from './preview-mode';
import { RunBoard } from './run-board';
import { HubMcp } from './sessions/hub-mcp';
import { openSessions } from './sessions/open-sessions';
import { openModels } from './setup/open-models';
import { openTools } from './share/open-tools';
import { openShell } from './shell/open-shell';
import { HubTransfers } from './transfers';
import { openWatch } from './watch/open-watch';
import { webLink } from './web-link';
import { CheckFence } from './workspace/check-fence';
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
  loginCommand(login, name, process.argv[3]);
} else {
  run(process.argv[2] === 'preview');
}

function run(preview: boolean): void {
  const model = process.env.MOIDA_HUB_L2 ?? 'haiku';
  let link: HubLink | null = null;
  let server: string | null = null;
  let loggingIn = false;
  let token: (() => Promise<string>) | null = null;
  const moda = new AppModa(
    (line) => {
      for (const part of [tools.overlap, ask, autos]) part.heard(line);
      if (!line) return od.buddy.clear();
      od.buddy.heard(line);
    },
    new OwnClaude(join(hubHome, 'hub-claude.json')),
    new OwnCodex(join(hubHome, 'hub-codex.json')),
  );
  const undo = new FileUndo();
  void undo.prune();
  const key = () => (token ? token() : Promise.reject(new Error('로그인 전이에요')));
  const transfers = new HubTransfers(() => server, key);
  // 명령 책 (T8c): 서버가 이 허브에 맞는 것만 내려보내고 commands-<서버 · 기기>.json에 둔다. 앱은 할 수 있는 일로 보인다
  // 세션 가져오기 (T6): 보낸 자리는 서버 · 허브 기기마다 따로 기억한다 (다른 서버 · 다시 로그인하면 처음부터)
  let pushed: PushedFiles | null = null;
  const mcp = new HubMcp(() => server, key);
  // 세션 탭은 앱 화면과 서버(웹의 컴퓨터 칸, L1) 둘에
  const tab = openSessions(hubHome, {
    pushed: () => pushed,
    mcp,
    show: (screen) => {
      bridge.sessions(screen);
      link?.sessionsState(screen);
    },
    showSkip: (view) => bridge.skip(view),
  });
  const { sessions, auto } = tab;
  // 지난 세션 붙이기 (F1): 고르기는 앱 안의 러너가 하므로 러너가 없는 빌드에는 없다
  // 쓰던 도구에서 Moda에게 맡기기 (A2)도 앱 안의 Moda가 일하므로 같다
  const tools = openTools(hubHome, moda, {
    push: () => auto.flush(),
    skip: tab.skip,
    bridge: () => bridge,
    mcp,
    site: () => server,
    status: () => link?.status ?? null,
    buddy: () => od.buddy,
    workspaces: () => workspaces,
    working: () => od.buddy.working || shell.procs.list().length > 0,
  });
  let hubId: string | null = null;
  const at = () => server;
  const opened = openShell(hubHome, transfers, () => bridge, at);
  const { shell, pages } = opened;
  // 저장소의 사본 (O2, 5n): 새 사본이 준비되면 러너가 일할 폴더도 늘린다
  const tests = new CheckFence(opened.fence, () => bridge);
  const folders = () => {
    const now = link?.status;
    if (now) moda.useFolders(workspaces.folders(now.paused, now.grants));
  };
  const workspaces = new Workspaces(hubHome, undo, folders, undefined, undefined, tests);
  // 데스크톱 손가락: Windows(H4a) · macOS(H4b)
  const desk = AsideDesk.open(() => bridge);
  // 누를 곳 표시(H4g)는 앱 창이 그린다. 화면의 흐름을 보고 다루는 모델(V1)은 이 컴퓨터의 claude가 있을 때만
  const own = () => moda.claudeEnv();
  const here = { model, here: () => models.here(), env: own };
  const screen = openDesktop(hubHome, desk, here, () => bridge, at);
  const { eyes, hand: desktop, page } = screen;
  const hands = new Hands([
    new FilesHand(undefined, undo, undefined, transfers),
    shell,
    ...(desktop ? [desktop] : []),
  ]);
  const bridge: AppBridge = new AppBridge({
    thumb: () => hands.thumb(),
    web: (id) => webLink(server, id) ?? '',
  });
  // 앱에서 Moda에게 바로 맡기기 (T7): 이 컴퓨터를 대상으로 한 대화를 열고 소식을 길게 기다려 받는다
  const inLine = () => link?.local.inLine ?? [];
  const loggedIn = () => token !== null;
  const ask = openAsk(hubHome, mcp, loggedIn, bridge, workspaces, inLine, pages);
  // 따라다니는 O.D (V2, 5p): 지금 하는 일 · 생각 · 답을 기다리는 세션
  const od = openBuddy(hubHome, mcp, bridge, { server: at, hubId: () => hubId });
  // 맡겨 두면 도는 일 (8r장): 보내기 직전에 멈춰 두기 · 자동화 목록 · 켤 때 켜기 · 잠들지 않기
  const parts = { hubHome, model, moda, bridge, mcp, link: () => link, server: at };
  const { works } = ask.commands;
  const autos = openAuto({ ...parts, loggedIn, screen, buddy: od.buddy, works });
  // 답장을 기다리는 대화창 (V5b, 5z-3): 이 컴퓨터의 claude가 있을 때만
  const watch = openWatch({
    desk,
    model,
    env: own,
    ready: () => eyes.ready,
    bridge,
    buddy: od.buddy,
  });
  const previewMode = new PreviewMode((on, skipped) => bridge.preview(on, skipped));
  previewMode.set(false);
  bridge.skip(tab.skip.view());
  tools.open();
  screen.open();
  const board = new RunBoard({
    thumb: () => hands.thumb(),
    changed: (what) => {
      if (what === 'today') return bridge.today(board.today);
      od.ran(board.run);
      ask.trail.ran(board.run);
    },
  });
  page?.planned((id, acts) => board.plan(id, acts));
  // 오래 도는 명령 · 되돌리기 목록 (H3b): 바뀌면 앱 화면과 서버에
  opened.show(bridge, () => link?.procsChanged());
  // macOS 권한 (H4b): 지금 모습만 알리고, 묻는 창은 앱에서 사람이 누를 때만
  const permit = DeskPermit.here(desk, hubHome, pkg.version, (p) => bridge.osPerm(p));
  void permit?.check();
  const undos = () => void undo.list().then((items) => bridge.undos(items));
  undo.onChange(undos);
  undos();
  const putAway = () => {
    opened.close();
    page?.close();
    workspaces.quit();
    desk?.close();
  };
  process.on('exit', putAway);
  const models = openModels({ ...parts, desktop: desk !== null });
  const { setup, first, serverL2, ready } = models;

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
    screen.use(books);
    link = new HubLink({
      server: site,
      token: key,
      identity: { name, os, arch: process.arch, appVersion: pkg.version },
      hands,
      l2: models.l2,
      confirm: autos.confirm,
      asksGrants: true,
      onStatus: (status) => {
        hubId = status.hubId;
        // 앞 로그인의 연결이 늦게 알린 것에는 띄우지 않는다: 지금 연결이 welcome을 받았을 때만
        if (link?.connected) moda.join();
        bridge.status(status);
        od.buddy.here();
        moda.useFolders(workspaces.folders(status.paused, status.grants));
        ready();
      },
      observer: ask.trail.beside(board),
      procs: shell.procs,
      onL2Answer: (re, body) => serverL2.answered(re, body),
      books,
      workspaces,
      watches: watch.watches,
      github: models.github,
      preview: previewMode,
      direct: tools.direct,
      overlaps: tools.overlap.desk,
      sessions: {
        set: (on, from, tools) => auto.set(on, from, tools),
        importNow: tab.commands.sessionsImport,
      },
    });
    serverL2.attach(link);
    bridge.login('done', site);
    tools.attach(site, device);
    link.sessionsState(tab.screen());
    link.connect();
    const { flows, icons } = books;
    moda.start(site, token, link.local, watch.watches, flows, pages, ask.ships, icons);
  };
  const commands: AppCommands = {
    pause: (paused) => link?.pause(paused),
    grantOff: (grantId) => link?.grantOff(grantId),
    grantAnswer: (grantId, ok) => link?.grantAnswer(grantId, ok),
    stop: (scriptId) => link?.stopRun(scriptId),
    watch: (open) => board.watch(open),
    quit: () => {
      watch.watches?.stopAll('app_closed');
      tools.halt();
      moda.stop();
      permit?.stop();
      void screen.leave().finally(putAway);
      link?.close();
      models.stop();
      setTimeout(() => process.exit(0), 400);
    },
    login: (site) => {
      if (loggingIn) return;
      loggingIn = true;
      bridge.login('waiting', site);
      login
        .login(site, name, (line) => console.error(line))
        .then(
          (c) => {
            start(c.site, () => login.token());
            first.begin();
            bridge.answerReady();
          },
          (error: Error) => bridge.login('needed', null, error.message),
        )
        .finally(() => {
          loggingIn = false;
        });
    },
    logout: () => {
      watch.watches?.stopAll('app_closed');
      tools.forget();
      moda.stop();
      link?.close();
      link = null;
      server = null;
      token = null;
      pushed = null;
      auto.halt();
      for (const part of [ask, autos]) part.stop();
      od.buddy.here();
      login.forget();
      models.forget();
      first.end();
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
    osPermOpen: (pane) => void permit?.open(pane),
    ...tab.commands,
    claudeLogin: (value) => void setup.use(value),
    ...models.commands,
    ...screen.commands(() => board.run !== null),
    ...tools.commands,
    ...ask.commands,
    ...autos.commands,
    // 멈춤 단축키 (H4h): 스크립트 · 오래 도는 명령을 멈추고 서버에 알린다 (서버는 이 컴퓨터를 향한 대화의 차례를 멈춘다)
    halt: (reason) => {
      link?.halt(reason);
      shell.procs.stopAll();
      workspaces.halt();
      void screen.leave();
      watch.watches?.stopAll('halted');
      od.buddy.halted();
    },
    preview: (on) => previewMode.set(on),
    ...od.commands,
    ...watch.commands,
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
