import { type ChildProcess, spawn } from 'node:child_process';
import { killTree, OWN_GROUP } from '../process-tree';
import type { FoundCli } from '../runner-cli';
import { RunnerCli } from '../runner-cli';
import { ghHome, installGh } from './gh-install';

/** gh가 끝난 모습. code가 null이면 띄우지 못했다 */
export interface GhEnd {
  readonly code: number | null;
  readonly out: string;
  /** 표준 오류. 로그인 화면은 여기로 나온다: 어디에도 적지 않는다 */
  readonly err: string;
}

export class GhError extends Error {
  constructor(
    message: string,
    /** 로그인하지 않았거나 끝났다 */
    readonly login = false,
  ) {
    super(message);
  }
}

// GitHub 공식 CLI(gh)를 부르는 자리 (2026-12-30, docs/허브.md 5d-7). 로그인은 gh가 이 컴퓨터의 비밀 저장소에 두고,
// 앱은 토큰을 꺼내지 않는다 (`gh auth token`을 부르지 않는다). 사람이 이미 쓰던 gh가 있으면 그 로그인을 함께 쓴다
export class GhCli {
  /** 로그인하지 않았을 때 gh가 끝나는 코드 */
  private static readonly NO_LOGIN = 4;
  private static readonly LIMIT_MS = 30_000;
  private static readonly OUT_MAX = 16 * 1024 * 1024;

  constructor(
    private readonly hubHome: string,
    /** 시험이 바꿔 끼운다 */
    private readonly find: () => FoundCli | null = () =>
      RunnerCli.find('gh') ?? RunnerCli.find(ghHome(hubHome)),
    private readonly installer: (stop: AbortSignal) => Promise<string | null> = (stop) =>
      installGh(hubHome, stop),
  ) {}

  get ready(): boolean {
    return this.find() !== null;
  }

  install(stop: AbortSignal): Promise<string | null> {
    return this.installer(stop);
  }

  /** GitHub의 읽기 API 하나 */
  async api(path: string): Promise<unknown> {
    const { code, out, err } = await this.run(['api', path]);
    if (code === 0) {
      try {
        return JSON.parse(out);
      } catch {
        throw new GhError('GitHub의 답을 읽지 못했어요');
      }
    }
    if (code === GhCli.NO_LOGIN || /HTTP 401|Bad credentials/i.test(err))
      throw new GhError('GitHub에 다시 로그인해 주세요', true);
    if (/HTTP 403|rate limit/i.test(err))
      throw new GhError('GitHub가 지금은 받지 않아요. 잠시 뒤에 다시 해 주세요');
    throw new GhError('GitHub에 닿지 않아요. 인터넷 연결을 확인해 주세요');
  }

  /** 끝까지 돌린다. heard는 표준 오류가 올 때마다 지금까지의 글 */
  run(
    args: readonly string[],
    stop: AbortSignal = AbortSignal.timeout(GhCli.LIMIT_MS),
    heard?: (err: string) => void,
  ): Promise<GhEnd> {
    const cli = this.find();
    if (!cli) return Promise.resolve({ code: null, out: '', err: '' });
    const child: ChildProcess = spawn(cli.bin, cli.args(args), {
      ...{ cwd: this.hubHome, env: GhCli.env(cli), windowsHide: true, detached: OWN_GROUP },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let [out, err] = ['', ''];
    child.stdout?.setEncoding('utf8').on('data', (text: string) => {
      if (out.length < GhCli.OUT_MAX) out += text;
    });
    child.stderr?.setEncoding('utf8').on('data', (text: string) => {
      err = (err + text).slice(-8000);
      heard?.(err);
    });
    return new Promise((resolve) => {
      const kill = () => killTree(child, 'SIGKILL');
      const end = (code: number | null) => {
        stop.removeEventListener('abort', kill);
        resolve({ code, out, err });
      };
      child.once('error', () => end(null));
      child.once('close', (code) => end(code ?? -1));
      if (stop.aborted) kill();
      else stop.addEventListener('abort', kill, { once: true });
    });
  }

  /** git이 이 로그인을 쓰게 하는 설정 (받은 저장소에 남는다). gh가 없으면 없다 */
  helper(): string | null {
    const cli = this.find();
    if (!cli) return null;
    const words = [cli.bin, ...cli.args([])].map(
      (w) => `'${w.replaceAll('\\', '/').replaceAll("'", `'\\''`)}'`,
    );
    return `!${words.join(' ')} auth git-credential`;
  }

  /** 환경 변수로 준 다른 토큰 · 호스트를 쓰지 않는다. 묻지 않고 통계를 보내지 않는다 */
  static env(cli: FoundCli | null): NodeJS.ProcessEnv {
    const own = Object.entries(process.env).filter(([name]) => {
      const key = name.toUpperCase();
      return key === 'GH_CONFIG_DIR' || !/^(GH_|GITHUB_|DEBUG$|PATH$)/.test(key);
    });
    const path = cli?.pathFor(process.env.PATH) ?? process.env.PATH;
    return {
      ...Object.fromEntries(own),
      PATH: RunnerCli.find('git')?.pathFor(path) ?? path,
      GH_PROMPT_DISABLED: '1',
      GH_NO_UPDATE_NOTIFIER: '1',
      GH_TELEMETRY: 'false',
      NO_COLOR: '1',
    };
  }
}
