import { execFile } from 'node:child_process';
import { join } from 'node:path';

/** git이 실패했다. missing이면 git이 깔려 있지 않다 */
export class GitError extends Error {
  constructor(
    message: string,
    readonly missing = false,
  ) {
    super(message);
  }
}

// 앱이 정해 둔 git 명령만 부른다 (O2, docs/허브.md 5n). 셸을 거치지 않고, 저장소의 훅 · fsmonitor는 돌리지 않으며,
// 자격 · 편집기를 묻지 않는다. 사람의 환경에 남은 GIT_* (GIT_DIR 등)는 넘기지 않는다
export class Git {
  /** 큰 저장소의 사본을 만들 때까지 기다리는 시간 */
  private static readonly TIMEOUT_MS = 10 * 60_000;
  private static readonly BUFFER = 64 * 1024 * 1024;
  private readonly fixed: readonly string[];
  private readonly env: NodeJS.ProcessEnv;

  constructor(home: string) {
    this.fixed = [
      '-c',
      `core.hooksPath=${join(home, 'no-hooks')}`,
      '-c',
      'core.fsmonitor=false',
      ...(process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : []),
    ];
    const own = Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('GIT_'));
    this.env = {
      ...Object.fromEntries(own),
      GIT_TERMINAL_PROMPT: '0',
      GIT_OPTIONAL_LOCKS: '0',
      LC_ALL: 'C',
    };
  }

  /** 폴더에서 git을 부르고 나온 글을 준다 */
  async run(cwd: string, args: readonly string[], input?: string): Promise<string> {
    return (await this.bytes(cwd, args, input)).toString('utf8');
  }

  /** 나온 것을 바이트 그대로 (파일의 내용) */
  bytes(cwd: string, args: readonly string[], input?: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = execFile(
        'git',
        [...this.fixed, ...args],
        {
          cwd,
          encoding: 'buffer',
          env: this.env,
          timeout: Git.TIMEOUT_MS,
          maxBuffer: Git.BUFFER,
          windowsHide: true,
        },
        (error, stdout, stderr) => {
          if (!error) return resolve(stdout);
          // 원격 주소에 든 자격은 오류 글에 남기지 않는다
          const said = Git.clean(stderr.toString('utf8'));
          reject(new GitError(said || Git.clean(error.message), error.code === 'ENOENT'));
        },
      );
      child.stdin?.on('error', () => {});
      child.stdin?.end(input ?? '');
    });
  }

  private static clean(text: string): string {
    const last = text.trim().split('\n').slice(-3).join(' ');
    return last.replace(/:\/\/[^/\s@]+@/g, '://').slice(0, 300);
  }

  /** 실패하면 null (있는지 묻는 명령). git이 없으면 그대로 실패한다 */
  async ask(cwd: string, args: readonly string[], input?: string): Promise<string | null> {
    try {
      return (await this.run(cwd, args, input)).trimEnd();
    } catch (error) {
      if (error instanceof GitError && !error.missing) return null;
      throw error;
    }
  }
}
