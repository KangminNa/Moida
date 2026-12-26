import { spawn } from 'node:child_process';
import { killTree, OWN_GROUP } from '../process-tree';

/** 앱에서 설치하고 로그인하는 AI */
export type OwnAi = 'claude' | 'codex';

const FROM = {
  claude: { at: 'https://claude.ai/install', shell: 'bash' },
  codex: { at: 'https://chatgpt.com/codex/install', shell: 'sh' },
} as const;

/** 앱이 대신 돌리는 공식 설치 명령 (화면에도 이대로 보인다. 앱에서 안 되면 사람이 터미널에 붙여 넣는다) */
export function installLine(ai: OwnAi, platform: NodeJS.Platform = process.platform): string {
  const { at, shell } = FROM[ai];
  return platform === 'win32' ? `irm ${at}.ps1 | iex` : `curl -fsSL ${at}.sh | ${shell}`;
}

// 받다 끊긴 스크립트를 돌리지 않게 다 받은 뒤에 돌린다
const unix = ({ at, shell }: (typeof FROM)[OwnAi]) =>
  [
    'd=$(mktemp -d) || exit 1',
    `trap 'rm -rf "$d"' EXIT`,
    `curl -fsSL --connect-timeout 20 ${at}.sh -o "$d/install.sh" || exit 90`,
    `${shell} "$d/install.sh"`,
  ].join('\n');
const windowsScript = ({ at }: (typeof FROM)[OwnAi]) =>
  [
    "$ErrorActionPreference = 'Stop'",
    // Codex의 설치 프로그램은 tar를 이름으로 부른다. Git의 tar가 먼저 잡히면 C:\ 경로를 원격 주소로 읽는다
    '$env:Path = "$env:SystemRoot\\System32;$env:Path"',
    `try { $s = Invoke-RestMethod ${at}.ps1 } catch { exit 90 }`,
    'Invoke-Expression $s',
  ].join('\n');

const LIMIT_MS = 10 * 60_000;
const NOT_FETCHED = 90;
/** Codex의 설치 프로그램이 터미널에 묻지 않게 한다 */
const QUIET = { CODEX_NON_INTERACTIVE: '1' };

/**
 * 만든 회사의 공식 설치 프로그램으로 이 사용자에게 설치한다 (관리자 권한 없이, 사람이 누를 때만).
 * 잘 끝나면 null, 아니면 까닭 한 줄
 */
export function installCli(ai: OwnAi, signal: AbortSignal): Promise<string | null> {
  const windows = process.platform === 'win32';
  const env = { ...process.env, ...QUIET };
  const child = windows
    ? spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          windowsScript(FROM[ai]),
        ],
        { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, env },
      )
    : spawn('/bin/bash', ['-c', unix(FROM[ai])], {
        stdio: ['ignore', 'ignore', 'pipe'],
        detached: OWN_GROUP,
        env,
      });
  let said = '';
  child.stderr.setEncoding('utf8').on('data', (text: string) => {
    said = (said + text).slice(-2000);
  });
  return new Promise((resolve) => {
    let late = false;
    const stop = () => killTree(child, 'SIGTERM');
    const timer = setTimeout(() => {
      late = true;
      stop();
    }, LIMIT_MS);
    const end = (why: string | null) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      resolve(why);
    };
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
    child.once('error', () => end('설치 프로그램을 실행하지 못했어요'));
    child.once('exit', (code) => {
      if (code === 0) end(null);
      else if (signal.aborted) end('설치를 멈췄어요');
      else if (late) end('10분 안에 끝나지 않아 멈췄어요');
      else if (code === NOT_FETCHED)
        end('설치 프로그램을 받지 못했어요. 인터넷 연결을 확인해 주세요');
      else {
        // 끝난 뒤에 오는 마지막 줄까지 적는다. close는 설치가 남긴 프로세스가 붙들 수 있어 기다리지 않는다
        setTimeout(() => console.error(`[setup] ${ai} 설치 실패: ${said.trim()}`), 300);
        end(`설치하지 못했어요 (코드 ${code ?? '없음'})`);
      }
    });
  });
}
