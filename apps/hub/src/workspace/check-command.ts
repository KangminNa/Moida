import { type ChildProcess, spawn } from 'node:child_process';
import { delimiter, dirname } from 'node:path';
import { killTree, OWN_GROUP } from '../process-tree';
import { RunnerCli } from '../runner-cli';
import type { FencedRun } from '../shell/fence';
import { quietEnv } from '../shell/shell-env';

/** 명령을 격리로 감싼다 */
export type Wrap = (argv: readonly string[], env: NodeJS.ProcessEnv) => Promise<FencedRun>;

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
    private readonly wrap: Wrap | null = null,
  ) {}

  async run(): Promise<CommandEnd> {
    const found = RunnerCli.find(this.argv[0] ?? '');
    if (found === null) return { code: null, why: 'missing', out: '' };
    const argv = [found.bin, ...found.args(this.argv.slice(1))];
    const env = CheckCommand.env(found.file);
    const run = (await this.wrap?.(argv, env)) ?? { argv, env, done: () => [] };
    try {
      if (this.why !== null) return { code: null, why: this.why, out: '' };
      return await this.spawn(run);
    } finally {
      run.done();
    }
  }

  private spawn({ argv: [bin = '', ...args], env }: FencedRun): Promise<CommandEnd> {
    return new Promise((resolve) => {
      const child = spawn(bin, args, {
        cwd: this.cwd,
        shell: false,
        windowsHide: true,
        detached: OWN_GROUP,
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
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
        killTree(child, 'SIGKILL');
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
    if (this.child) killTree(this.child, 'SIGKILL');
  }

  private end(why: 'timeout' | 'stopped'): void {
    this.why ??= why;
    const child = this.child;
    if (!child) return;
    killTree(child, 'SIGTERM');
    // 사람이 멈춘 것은 곧 합치거나 치우려는 것이라 오래 기다리지 않는다
    const wait = why === 'stopped' ? 1000 : CheckCommand.KILL_MS;
    this.hard ??= setTimeout(() => killTree(child, 'SIGKILL'), wait);
  }

  /** CI: 묻지 않고, 바뀌기를 기다리는 모드로 뜨지 않게. 찾은 프로그램의 폴더와 앱의 node는 PATH의 맨 뒤에 */
  private static env(file: string): NodeJS.ProcessEnv {
    const name = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    const dirs = [
      ...(process.env[name] ?? '').split(delimiter),
      dirname(file),
      dirname(process.execPath),
    ];
    // 명령은 사람이 정했지만 도는 코드는 Moda가 고친 것이다: 토큰 · 키는 넘기지 않는다
    const own = Object.entries(quietEnv([], process.env).env).filter(
      ([k]) => !k.toUpperCase().startsWith('GIT_'),
    );
    return {
      ...Object.fromEntries(own),
      [name]: [...new Set(dirs.filter((d) => d && d !== '.'))].join(delimiter),
      CI: '1',
      NO_COLOR: '1',
      GIT_TERMINAL_PROMPT: '0',
    };
  }
}
