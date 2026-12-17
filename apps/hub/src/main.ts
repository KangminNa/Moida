import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { BrowserHand } from './browser/browser-hand';
import { BrowserSession } from './browser/browser-session';
import { Hands } from './hands';
import { HubLink } from './hub-link';
import { HubLogin } from './hub-login';
import { ClaudeL2, type L2, NO_L2 } from './l2';
import { ShellBridge } from './shell-bridge';

// 허브 core의 시작점. 셸(Tauri)이 옆 프로세스로 띄운다.
//   login <블로그 주소>: 브라우저로 허브 기기를 승인받아 열쇠 파일에 둔다 (scope hub)
//   (인자 없음): 열쇠 파일로 서버에 붙는다. 열쇠는 연결할 때마다 끝나 가면 새로 받는다
// 환경 변수: MOIDA_HUB_HOME (열쇠 파일의 폴더, 기본 ~/.moida) · MOIDA_HUB_NAME (없으면 컴퓨터 이름)
//   MOIDA_HUB_L2 (claude 모델 이름, 기본 haiku, off면 L2 없이 exact 단계만)
//   개발용: MOIDA_HUB_SERVER · MOIDA_HUB_TOKEN을 주면 열쇠 파일 대신 그 토큰으로
//   MOIDA_HUB_BROWSER (브라우저 실행 파일, 없으면 Chrome → Edge를 찾는다)
// 손: 브라우저(H2). 파일 · 셸(H3) · 데스크톱(H4)은 그 단계에서 붙인다

const name = (process.env.MOIDA_HUB_NAME ?? hostname()).slice(0, 80);
const login = new HubLogin(
  join(process.env.MOIDA_HUB_HOME ?? join(homedir(), '.moida'), 'hub.json'),
);

if (process.argv[2] === 'login') {
  const site = process.argv[3];
  if (!site) {
    console.error('블로그 주소를 적어 주세요: login https://…');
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
  run();
}

function run(): void {
  const saved = login.read();
  const server = process.env.MOIDA_HUB_SERVER ?? saved?.site;
  const token = process.env.MOIDA_HUB_TOKEN ?? (saved ? () => login.token() : undefined);
  if (!server || !token) {
    console.error('허브 로그인이 없어요. 먼저 login <블로그 주소>');
    process.exit(2);
  }
  const pick = BrowserSession.find();
  const browser = pick ? new BrowserSession(pick) : null;
  const bridge = new ShellBridge(process.stdin, process.stdout);
  const model = process.env.MOIDA_HUB_L2 ?? 'haiku';
  let link: HubLink | null = null;
  const l2: L2 = model === 'off' ? NO_L2 : new ClaudeL2(model, 'claude', () => link?.l2Changed());
  if (l2 instanceof ClaudeL2) l2.start();

  const os =
    process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux';
  link = new HubLink({
    server,
    token,
    identity: {
      name,
      os,
      arch: process.arch,
      appVersion: '0.1.0',
    },
    hands: new Hands(browser ? [new BrowserHand(browser)] : []),
    l2,
    confirm: bridge,
    onStatus: (status) => bridge.status(status),
  });
  bridge.listen({
    pause: (paused) => link?.pause(paused),
    grantOff: (grantId) => link?.grantOff(grantId),
    quit: () => {
      link?.close();
      void browser?.close();
      if (l2 instanceof ClaudeL2) l2.stop();
      setTimeout(() => process.exit(0), 200);
    },
  });
  link.connect();
}
