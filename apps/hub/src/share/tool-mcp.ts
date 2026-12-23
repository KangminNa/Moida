import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, posix } from 'node:path';
import type { Tool } from '@moida/transcript';
import { HookError } from './tool-hook';

/** 도구의 명령을 한 번 돌린다. missing: 이 컴퓨터에 그 명령이 없다 */
export type CliRun = (name: string, args: readonly string[]) => Promise<'done' | 'missing'>;

/**
 * Claude Code · Codex에 우리 MCP(지난 세션 찾기 moida-past F2 · Moda에게 맡기기 moida-moda A2)를 넣고 뺀다 (docs/세션.md 11장).
 * 넣고 빼기는 도구의 명령(mcp add · remove)으로 한다: Claude Code는 ~/.claude.json에 제 상태를 늘 다시 써서 우리가 고치면 서로 덮는다.
 * 있는지는 설정 파일을 읽기만 해서 본다 (명령은 서버를 띄워 보느라 느리다)
 */
export class ToolMcp {
  static readonly NAME = 'moida-past';

  constructor(
    readonly tool: Tool,
    /** HookFiles의 실행 파일 */
    private readonly bin: string,
    private readonly run: CliRun = ToolMcp.cli(),
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly home: string = homedir(),
    /** 도구에 적는 MCP의 이름. Moda에게 맡기기(A2)는 moida-moda */
    private readonly server: string = ToolMcp.NAME,
  ) {}

  has(): boolean {
    try {
      if (this.tool === 'codex') {
        const root = this.env.CODEX_HOME?.trim() || join(this.home, '.codex');
        const toml = readFileSync(join(root, 'config.toml'), 'utf8');
        return new RegExp(`^\\s*\\[mcp_servers\\.(["']?)${this.server}\\1\\]`, 'm').test(toml);
      }
      const root = this.env.CLAUDE_CONFIG_DIR?.trim() || this.home;
      const json = JSON.parse(readFileSync(join(root, '.claude.json'), 'utf8'));
      return json?.mcpServers?.[this.server] !== undefined;
    } catch {
      return false;
    }
  }

  /** 이미 있으면 그대로 둔다: 부르는 명령은 늘 같은 자리(~/.moida/bin)다. 명령이 없는 도구는 조용히 건너뛴다 */
  async install(): Promise<void> {
    if (this.has()) return;
    const launch =
      this.platform === 'win32'
        ? ['cmd.exe', '/d', '/c', this.bin, this.tool]
        : [this.bin, this.tool];
    await this.run(this.name, ['mcp', 'add', ...this.scope, this.server, '--', ...launch]);
  }

  async remove(): Promise<void> {
    if (this.has()) await this.run(this.name, ['mcp', 'remove', ...this.scope, this.server]);
  }

  /** 두 스위치(F2 · A2)가 같은 설정 파일을 함께 고치지 않게 한 번에 하나씩 */
  static inTurn(run: CliRun): CliRun {
    let line: Promise<unknown> = Promise.resolve();
    return (name, args) => {
      const next = line.then(() => run(name, args));
      line = next.catch(() => {});
      return next;
    };
  }

  private get name(): string {
    return this.tool === 'codex' ? 'codex' : 'claude';
  }

  /** Claude Code는 기본이 그 폴더만이다. 모든 폴더에서 쓰게 */
  private get scope(): string[] {
    return this.tool === 'codex' ? [] : ['-s', 'user'];
  }

  /**
   * 이 컴퓨터의 명령 돌리기. Finder에서 뜬 앱은 PATH가 짧아 흔한 설치 폴더를 더 본다.
   * Windows의 npm은 claude.cmd를 깔아 셸 없이 못 띄운다: cmd를 거치고, 따옴표로 지킬 수 없는 글자(" %)는 거절한다
   */
  static cli(
    platform: NodeJS.Platform = process.platform,
    env: NodeJS.ProcessEnv = process.env,
    home: string = homedir(),
  ): CliRun {
    return (name, args) =>
      new Promise((resolve, reject) => {
        const failed = (why: string) =>
          reject(new HookError(`${name}에 Moida 도구를 넣거나 빼지 못했어요: ${why}`));
        const options = { cwd: home, timeout: 20_000, windowsHide: true };
        if (platform === 'win32') {
          if (args.some((a) => /["%]/.test(a))) return failed('쓸 수 없는 글자가 든 폴더예요');
          const line = [name, ...args.map((a) => `"${a}"`)].join(' ');
          const all = ['/d', '/s', '/c', `"where ${name} >nul 2>nul || exit 9009 & ${line}"`];
          const verbatim = { ...options, env, windowsVerbatimArguments: true };
          execFile('cmd.exe', all, verbatim, (error, _out, err) => {
            if (!error) return resolve('done');
            if (error.code === 9009) return resolve('missing');
            failed(ToolMcp.why(err, error));
          });
          return;
        }
        const dirs = ['.local/bin', '.claude/local', '.npm-global/bin', '.bun/bin', '.volta/bin'];
        const more = [
          ...dirs.map((d) => posix.join(home, d)),
          '/opt/homebrew/bin',
          '/usr/local/bin',
        ];
        const PATH = [...(env.PATH ?? '').split(':').filter(Boolean), ...more].join(':');
        execFile(name, args, { ...options, env: { ...env, PATH } }, (error, _out, err) => {
          if (!error) return resolve('done');
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return resolve('missing');
          failed(ToolMcp.why(err, error));
        });
      });
  }

  private static why(stderr: string, error: Error): string {
    return (stderr.trim().split('\n').pop() || error.message).slice(0, 200);
  }
}
