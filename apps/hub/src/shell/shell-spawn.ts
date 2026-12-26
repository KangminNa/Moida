import { spawn } from 'node:child_process';
import { killTree, OWN_GROUP } from '../process-tree';
import { ShellOutput } from './shell-output';
import type { ViewRun } from './shell-view';

/** 멈추라고 한 뒤 억지로 끄기까지 */
const KILL_MS = 5000;

export interface ShellEnd {
  readonly exit: number | null;
  readonly out: string;
  readonly err: string;
  readonly timedOut: boolean;
  readonly missing: boolean;
}

/** 프로세스 하나. 셸 없이, 입력은 stdin이 있을 때만, 시간이 지나거나 멈추면 자식까지 함께 끈다 */
export function spawnOnce(
  { argv, cwd, env }: ViewRun,
  seconds: number,
  stdin: string | null,
  signal: AbortSignal,
): Promise<ShellEnd> {
  return new Promise((resolve, reject) => {
    const out = new ShellOutput();
    const err = new ShellOutput();
    let timedOut = false;
    let missing = false;
    const child = spawn(argv[0] as string, argv.slice(1), {
      cwd,
      shell: false,
      windowsHide: true,
      detached: OWN_GROUP,
      stdio: [stdin === null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      env: { ...env, GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1', MOIDA_BY_MODA: '1' },
    });
    let hard: NodeJS.Timeout | null = null;
    const finish = (code: number | null) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      resolve({ exit: code, out: out.text(), err: err.text(), timedOut, missing });
    };
    const stop = () => {
      killTree(child, 'SIGTERM');
      // 끄기를 무시한 자식까지. 무리를 벗어난 자식이 출력을 쥐고 있어도 더 기다리지 않는다
      hard ??= setTimeout(() => {
        hard = null;
        killTree(child, 'SIGKILL');
        setTimeout(() => finish(child.exitCode), 1000);
      }, KILL_MS);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, seconds * 1000);
    signal.addEventListener('abort', stop, { once: true });
    child.stdout?.on('data', (c: Buffer) => out.push(c));
    child.stderr?.on('data', (c: Buffer) => err.push(c));
    if (stdin !== null) child.stdin?.end(stdin);
    child.on('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') missing = true;
      else reject(e);
    });
    child.on('close', (code) => {
      if (hard) {
        clearTimeout(hard);
        killTree(child, 'SIGKILL');
      }
      finish(code);
    });
  });
}
