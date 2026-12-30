import { execFile, spawn } from 'node:child_process';
import { join } from 'node:path';
import { killTree, OWN_GROUP } from '../process-tree';
import { RunnerCli } from '../runner-cli';
import { strayCommon } from './git-dir';

/** git이 실패했다. fatal이면 물음의 답이 아니다: git이 깔려 있지 않거나 저장소의 모양이 위험하다 */
export class GitError extends Error {
  constructor(
    message: string,
    readonly missing = false,
    readonly fatal = missing,
  ) {
    super(message);
  }
}

// 앱이 정해 둔 git 명령만 부른다 (O2, docs/허브.md 5n). 셸을 거치지 않고, 저장소의 훅 · fsmonitor · 서명 확인은 돌리지 않으며,
// 이름이 .git이 아닌 git 폴더(bare 저장소)를 스스로 찾아 들어가지 않는다. 자격 · 편집기를 묻지 않는다.
// 사람의 환경에 남은 GIT_* (GIT_DIR 등)는 넘기지 않는다.
// 저장소 설정의 filter(git-lfs · git-crypt)는 끄지 않는다: 끄면 바뀐 파일이 틀리게 보이고 커밋이 깨진다.
// 그래서 .git/config는 사람의 것으로 믿고, 파일 손이 거기에 쓰지 못하게 막는다 (files/obeyed-paths.ts).
// 안에 든 다른 저장소의 설정은 믿지 않는다: 하위 저장소의 바뀐 파일은 보지 않고(그 안에서 git이 따로 돈다), 설정을 엉뚱한 곳에서 읽는 저장소는 거절한다
export class Git {
  /** 큰 저장소의 사본을 만들 때까지 기다리는 시간 */
  private static readonly TIMEOUT_MS = 10 * 60_000;
  private static readonly BUFFER = 64 * 1024 * 1024;
  /** 실행할 git. Windows는 이름만 주면 지금 폴더(저장소)의 git.exe를 먼저 띄울 수 있어 찾아서 적는다 */
  private readonly file: string;
  /** 모든 명령의 앞에 붙는 설정 (셸의 보기 명령도 쓴다, ShellView) */
  readonly fixed: readonly string[];
  readonly env: NodeJS.ProcessEnv;

  /**
   * tight: 읽기 권한으로 돌리는 보기 (ShellView). 서명을 확인할 프로그램이 없고, 없는 것을 원격에서 받지 않으며,
   * log의 모양은 저장소가 고르지 못한다
   */
  constructor(home: string, tight = false) {
    const windows = process.platform === 'win32';
    this.file = RunnerCli.find('git')?.bin ?? (windows ? join(home, 'no-git') : 'git');
    this.fixed = [
      '-c',
      `core.hooksPath=${join(home, 'no-hooks')}`,
      '-c',
      'core.fsmonitor=false',
      '-c',
      'log.showSignature=false',
      '-c',
      'safe.bareRepository=explicit',
      '-c',
      'diff.ignoreSubmodules=dirty',
      ...(windows ? ['-c', 'core.longpaths=true'] : []),
      ...(tight ? ['-c', 'format.pretty=medium'] : []),
      ...(tight ? ['', 'openpgp.', 'ssh.', 'x509.'] : []).flatMap((kind) => [
        '-c',
        `gpg.${kind}program=${join(home, 'no-gpg')}`,
      ]),
    ];
    const own = Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('GIT_'));
    this.env = {
      ...Object.fromEntries(own),
      GIT_TERMINAL_PROMPT: '0',
      GIT_OPTIONAL_LOCKS: '0',
      LC_ALL: 'C',
      ...(tight ? { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' } : {}),
    };
  }

  /** 폴더에서 git을 부르고 나온 글을 준다 */
  async run(cwd: string, args: readonly string[], input?: string): Promise<string> {
    return (await this.bytes(cwd, args, input)).toString('utf8');
  }

  /** 나온 것을 바이트 그대로 (파일의 내용) */
  bytes(cwd: string, args: readonly string[], input?: string): Promise<Buffer> {
    if (strayCommon(cwd))
      return Promise.reject(
        new GitError('저장소의 .git에 알 수 없는 commondir 파일이 있어 열지 않았어요', false, true),
      );
    return new Promise((resolve, reject) => {
      const child = execFile(
        this.file,
        [...this.fixed, ...Git.outer(args)],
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

  /** 하위 저장소의 바뀐 파일은 보지 않는다. 저장소의 설정(.gitmodules)이 이기지 못하게 옵션으로 */
  private static outer(args: readonly string[]): readonly string[] {
    const [sub = '', ...rest] = args;
    return sub === 'diff' || sub === 'status' ? [sub, '--ignore-submodules=dirty', ...rest] : args;
  }

  /**
   * 오래 걸리는 명령 하나 (저장소 받기). 진행이 적히는 표준 오류를 오는 대로 준다. stop이 오면 자식까지 끈다.
   * 끝난 코드(띄우지 못했으면 null)와 마지막에 한 말
   */
  watch(
    cwd: string,
    args: readonly string[],
    env: NodeJS.ProcessEnv,
    heard: (text: string) => void,
    stop: AbortSignal,
  ): Promise<{ code: number | null; said: string }> {
    const child = spawn(this.file, [...this.fixed, ...args], {
      ...{ cwd, env, windowsHide: true, detached: OWN_GROUP },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let said = '';
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      said = (said + text).slice(-4000);
      heard(text);
    });
    return new Promise((resolve) => {
      let late: NodeJS.Timeout | undefined;
      const kill = () => {
        killTree(child, 'SIGTERM');
        late = setTimeout(() => killTree(child, 'SIGKILL'), 5_000);
      };
      const end = (code: number | null) => {
        clearTimeout(late);
        stop.removeEventListener('abort', kill);
        // 까닭은 마지막 몇 줄 앞에 있을 때가 많다. 진행을 고쳐 적은 줄은 뺀다
        const lines = said.split(/[\r\n]+/).filter((l) => !/\d+% \(/.test(l));
        resolve({ code, said: Git.clean(lines.slice(-8).join(' '), 1000) });
      };
      child.once('error', () => end(null));
      child.once('close', (code) => end(code ?? -1));
      if (stop.aborted) kill();
      else stop.addEventListener('abort', kill, { once: true });
    });
  }

  private static clean(text: string, max = 300): string {
    const last = text.trim().split('\n').slice(-3).join(' ');
    return last.replace(/:\/\/[^/\s@]+@/g, '://').slice(0, max);
  }

  /** 실패하면 null (있는지 묻는 명령). git이 없으면 그대로 실패한다 */
  async ask(cwd: string, args: readonly string[], input?: string): Promise<string | null> {
    try {
      return (await this.run(cwd, args, input)).trimEnd();
    } catch (error) {
      if (error instanceof GitError && !error.fatal) return null;
      throw error;
    }
  }
}
