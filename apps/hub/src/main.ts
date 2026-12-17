import { hostname } from 'node:os';
import { Hands } from './hands';
import { HubLink } from './hub-link';
import { ClaudeL2, type L2, NO_L2 } from './l2';
import { ShellBridge } from './shell-bridge';

// 허브 core의 시작점. 셸(Tauri)이 옆 프로세스로 띄우고 값은 환경 변수로 넘긴다:
//   MOIDA_HUB_SERVER (https://…) · MOIDA_HUB_TOKEN (허브 기기 토큰) · MOIDA_HUB_NAME (없으면 컴퓨터 이름)
//   MOIDA_HUB_L2 (claude 모델 이름, 기본 haiku, off면 L2 없이 exact 단계만)
// H1은 손이 없다 (H2 브라우저 → H3 파일 · 셸 → H4 데스크톱에서 붙인다)

const server = process.env.MOIDA_HUB_SERVER;
const token = process.env.MOIDA_HUB_TOKEN;
if (!server || !token) {
  console.error('MOIDA_HUB_SERVER와 MOIDA_HUB_TOKEN이 있어야 해요');
  process.exit(2);
}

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
    name: (process.env.MOIDA_HUB_NAME ?? hostname()).slice(0, 80),
    os,
    arch: process.arch,
    appVersion: '0.1.0',
  },
  hands: new Hands(),
  l2,
  confirm: bridge,
  onStatus: (status) => bridge.status(status),
});
bridge.listen({
  pause: (paused) => link?.pause(paused),
  grantOff: (grantId) => link?.grantOff(grantId),
  quit: () => {
    link?.close();
    if (l2 instanceof ClaudeL2) l2.stop();
    setTimeout(() => process.exit(0), 200);
  },
});
link.connect();
