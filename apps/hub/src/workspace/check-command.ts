import { type ChildProcess, spawn } from 'node:child_process';
import { delimiter, dirname } from 'node:path';
import { RunnerCli } from '../runner-cli';

/** 명령 하나의 끝. code가 null이면 끝까지 돌지 못했다 (why) */
export interface CommandEnd {
  readonly code: number | null;
  readonly why: 'timeout' | 'stopped' | 'missing' | 'killed' | null;
  readonly out: string;
}

// 사람이 정한 테스트 명령 하나를 폴더에서 돌린다 (O4c 2026-12-23, docs/허브.md 5u). 셸을 거치지 않는다.
// 테스트는 자식을 여럿 띄우므로 멈출 때 그 무리를 함께 끈다. 끝난 뒤에 남은 자식(개발 서버 등)도 끈다
export class CheckCommand {
  private static readonly RING = 64 * 1024;
  private static readonly KILL_MS = 5000;
  private child: ChildProcess | null = null;
  private why: 'timeout' | 'stopped' | null = null;
  private out = Buffer.alloc(0);
  private hard: NodeJS.Timeout | null = null;

  constructor(
    private readonly argv: readonly string[],
    private readonly cwd: string,
    private readonly maxMs: number,
  ) {}

  run(): Promise<CommandEnd> {
    if (this.why !== null) return Promise.resolve({ code: null, why: this.why, out: '' });
    const found = RunnerCli.find(this.argv[0] ?? '');
    if (found === null) return Promise.resolve({ code: null, why: 'missing', out: '' });
    return new Promise((resolve) => {
      const child = spawn(found.bin, found.args(this.argv.slice(1)), {
        cwd: this.cwd,
        shell: false,
        windowsHide: true,
        // 무리를 따로 만들어 자식까지 함께 끈다 (Windows는 taskkill)
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: CheckCommand.env(found.file),
      });
      this.child = child;
      const take = (chunk: Buffer) => {
        const joined = Buffer.concat([this.out, chunk]);
        this.out = joined.subarray(Math.max(0, joined.length - CheckCommand.RING));
      };
      child.stdout?.on('data', take);
      child.stderr?.on('data', take);
      const timer = setTimeout(() => this.end('timeout'), this.maxMs);
      let over = false;
      const done = (code: number | null, missing = false) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        if (this.hard) clearTimeout(this.hard);
        this.child = null;
        const why = this.why ?? (missing ? 'missing' : code === null ? 'killed' : null);
        resolve({ code: why === null ? code : null, why, out: this.out.toString('utf8') });
      };
      child.on('error', () => done(null, true));
      child.on('exit', (code) => {
        // 남은 자식이 출력을 쥐고 있으면 close가 오지 않는다
        CheckCommand.kill(child, 'SIGKILL');
        child.on('close', () => done(code));
        setTimeout(() => done(code), 1000);
      });
    });
  }

  stop(): void {
    this.end('stopped');
  }

  /** 앱이 꺼질 때: 기다리지 않고 바로 끈다 */
  kill(): void {
    this.why ??= 'stopped';
    if (this.child) CheckCommand.kill(this.child, 'SIGKILL');
  }

  private end(why: 'timeout' | 'stopped'): void {
    this.why ??= why;
    const child = this.child;
    if (!child) return;
    CheckCommand.kill(child, 'SIGTERM');
    // 사람이 멈춘 것은 곧 합치거나 치우려는 것이라 오래 기다리지 않는다
    const wait = why === 'stopped' ? 1000 : CheckCommand.KILL_MS;
    this.hard ??= setTimeout(() => CheckCommand.kill(child, 'SIGKILL'), wait);
  }

  private static kill(child: ChildProcess, signal: NodeJS.Signals): void {
    if (child.pid === undefined) return;
    if (process.platform === 'win32') {
      const pid = String(child.pid);
      spawn('taskkill', ['/pid', pid, '/T', '/F'], { windowsHide: true }).on('error', () => {});
      return;
    }
    try {
      process.kill(-child.pid, signal);
    } catch {
      // 이미 다 끝난 무리
    }
  }

  /** CI: 묻지 않고, 바뀌기를 기다리는 모드로 뜨지 않게. 찾은 프로그램의 폴더와 앱의 node는 PATH의 맨 뒤에 */
  private static env(file: string): NodeJS.ProcessEnv {
    const name = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    const dirs = [
      ...(process.env[name] ?? '').split(delimiter),
      dirname(file),
      dirname(process.execPath),
    ];
    const own = Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('GIT_'));
    return {
      ...Object.fromEntries(own),
      [name]: [...new Set(dirs.filter((d) => d && d !== '.'))].join(delimiter),
      CI: '1',
      NO_COLOR: '1',
      GIT_TERMINAL_PROMPT: '0',
    };
  }
}
