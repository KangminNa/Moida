import { spawn } from 'node:child_process';
import { killTree, OWN_GROUP } from '../process-tree';

/** 앱이 대신 돌리는 공식 설치 명령 (화면에도 이대로 보인다. 앱에서 안 되면 사람이 터미널에 붙여 넣는다) */
export function installLine(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? 'irm https://claude.ai/install.ps1 | iex'
    : 'curl -fsSL https://claude.ai/install.sh | bash';
}

// 받다 끊긴 스크립트를 돌리지 않게 다 받은 뒤에 돌린다
const UNIX = [
  'd=$(mktemp -d) || exit 1',
  `trap 'rm -rf "$d"' EXIT`,
  'curl -fsSL --connect-timeout 20 https://claude.ai/install.sh -o "$d/install.sh" || exit 90',
  'bash "$d/install.sh"',
].join('\n');
const WINDOWS = [
  "$ErrorActionPreference = 'Stop'",
  'try { $s = Invoke-RestMethod https://claude.ai/install.ps1 } catch { exit 90 }',
  'Invoke-Expression $s',
].join('\n');

const LIMIT_MS = 10 * 60_000;
const NOT_FETCHED = 90;

/**
 * Anthropic의 공식 설치 프로그램으로 Claude Code를 이 사용자에게 설치한다 (관리자 권한 없이, 사람이 누를 때만).
 * 잘 끝나면 null, 아니면 까닭 한 줄
 */
export function installClaude(signal: AbortSignal): Promise<string | null> {
  const windows = process.platform === 'win32';
  const child = windows
    ? spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS],
        { stdio: 'ignore', windowsHide: true },
      )
    : spawn('/bin/bash', ['-c', UNIX], { stdio: 'ignore', detached: OWN_GROUP });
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
      else end(`설치하지 못했어요 (코드 ${code ?? '없음'})`);
    });
  });
}
