import { spawn } from 'node:child_process';
import { killTree, OWN_GROUP } from '../process-tree';
import { RunnerCli } from '../runner-cli';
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

/**
 * 띄울 프로그램의 자리. Windows는 이름만 주면 지금 폴더(저장소)에 든 git.exe를 먼저 띄운다: PATH에서 찾아 적고,
 * 그 프로그램이 부르는 것도 지금 폴더를 보지 않게 한다. 없으면 null
 */
export function placed(
  argv: readonly string[],
  os: NodeJS.Platform = process.platform,
  find: (
    name: string,
  ) => { bin: string; args(a: readonly string[]): string[] } | null = RunnerCli.find,
): {
  readonly bin: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
} | null {
  const [name = '', ...args] = argv;
  if (os !== 'win32') return { bin: name, args, env: {} };
  const env = { NoDefaultCurrentDirectoryInExePath: '1' };
  if (/[/\\]/.test(name)) return { bin: name, args, env };
  const found = find(name);
  return found && { bin: found.bin, args: found.args(args), env };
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
    const at = placed(argv);
    if (!at) return resolve({ exit: null, out: '', err: '', timedOut, missing: true });
    const child = spawn(at.bin, at.args, {
      cwd,
      shell: false,
      windowsHide: true,
      detached: OWN_GROUP,
      stdio: [stdin === null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      env: { ...env, GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1', MOIDA_BY_MODA: '1', ...at.env },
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
