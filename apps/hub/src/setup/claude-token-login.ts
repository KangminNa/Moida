import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FoundCli } from '../runner-cli';
import { RunnerCli } from '../runner-cli';

/** 러너의 가짜 터미널 · 화면 읽기에서 쓰는 만큼 (runner/signin-terminal · signin-screen · claude-signin) */
interface Terminal {
  readonly exited: Promise<{ readonly code: number | null; readonly spawnError: string | null }>;
  write(text: string): void;
  kill(): Promise<void>;
}
interface SigninParts {
  readonly SigninTerminal: new (
    bin: string,
    args: readonly string[],
    env: Readonly<Record<string, string>>,
    onOutput: (text: string) => void,
    limitSeconds: number,
  ) => Terminal;
  readonly SigninScreen: new () => { add(chunk: string): void; readonly text: string };
  readonly ClaudeSignin: {
    new (): { read(text: string): { url: string } | null };
    token(text: string, ended: boolean): string | null;
  };
}

/** 로그인의 끝: 토큰이거나 까닭 한 줄. 멈췄으면 둘 다 null */
export interface LoginEnd {
  readonly token: string | null;
  readonly error: string | null;
}

// 이 컴퓨터 사람의 Claude 로그인: 공식 명령 `claude setup-token`을 앱이 대신 돌린다 (2026-12-26, docs/허브.md 처음 준비).
//   macOS · 리눅스  가짜 터미널 안에서. 브라우저는 명령이 직접 열고, 승인하면 스스로 끝나 화면에 1년 토큰을 그린다.
//                   브라우저가 코드를 보여 주면 앱에 붙여 넣은 것을 쳐 넣는다
//   Windows         가짜 터미널을 만들 수 없어 터미널 창을 열고, 나온 토큰을 사람이 앱에 붙여 넣는다
// 화면에는 토큰이 있어 어디에도 적지 않는다. 오류는 화면의 글 대신 정해진 문구로만
export class ClaudeTokenLogin {
  private static readonly LIMIT_MS = 5 * 60_000;
  /** 코드와 Enter를 함께 보내면 붙여 넣기로 읽혀 제출되지 않는다 (runner/signin-run.ts) */
  private static readonly ENTER_MS = 150;
  /** 로그인 명령이 다른 자격을 쓰지 않게 뺀다 */
  private static readonly DROPPED = /^(?:ANTHROPIC_|CLAUDE)/i;
  private terminal: Terminal | null = null;

  constructor(private readonly limitMs = ClaudeTokenLogin.LIMIT_MS) {}

  /** 터미널 창을 따로 열어야 하는 운영체제인가 */
  static get windowed(): boolean {
    return process.platform === 'win32';
  }

  async run(cli: FoundCli, onUrl: (url: string) => void, stop: AbortSignal): Promise<LoginEnd> {
    const { SigninTerminal } =
      RunnerCli.part<Pick<SigninParts, 'SigninTerminal'>>('signin-terminal');
    const { SigninScreen } = RunnerCli.part<Pick<SigninParts, 'SigninScreen'>>('signin-screen');
    const { ClaudeSignin } = RunnerCli.part<Pick<SigninParts, 'ClaudeSignin'>>('claude-signin');
    const dir = await mkdtemp(join(tmpdir(), 'moida-login-'));
    const screen = new SigninScreen();
    const reader = new ClaudeSignin();
    let told = false;
    let token: string | null = null;
    let end = () => {};
    const over = new Promise<void>((resolve) => {
      end = resolve;
    });
    const terminal = new SigninTerminal(
      cli.bin,
      ['setup-token'],
      { ...this.env(cli), CLAUDE_CONFIG_DIR: dir },
      (text) => {
        screen.add(text);
        const url = told ? null : reader.read(screen.text)?.url;
        if (url) {
          told = true;
          onUrl(url);
        }
        token ??= ClaudeSignin.token(screen.text, false);
        if (token) end();
      },
      this.limitMs / 1000 + 30,
    );
    this.terminal = terminal;
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      end();
    }, this.limitMs);
    stop.addEventListener('abort', end, { once: true });
    if (stop.aborted) end();
    try {
      const exit = await Promise.race([terminal.exited, over.then(() => null)]);
      token ??= ClaudeSignin.token(screen.text, exit?.code === 0);
      if (token) return { token, error: null };
      if (stop.aborted) return { token: null, error: null };
      if (late) return { token: null, error: '5분 안에 로그인을 마치지 못했어요' };
      if (exit?.spawnError) return { token: null, error: '로그인 명령을 실행하지 못했어요' };
      return {
        token: null,
        error: told ? '로그인을 마치지 못했어요' : '로그인 주소를 받지 못했어요',
      };
    } finally {
      clearTimeout(timer);
      stop.removeEventListener('abort', end);
      this.terminal = null;
      await terminal.kill();
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** 브라우저가 보여 준 코드를 쳐 넣는다 */
  code(code: string): void {
    const { terminal } = this;
    terminal?.write(code);
    setTimeout(() => terminal?.write('\r'), ClaudeTokenLogin.ENTER_MS);
  }

  /** Windows: 터미널 창에서 setup-token. 창은 끝난 뒤에도 남는다 (토큰을 복사해야 한다) */
  openWindow(cli: FoundCli): Promise<boolean> {
    const child = spawn(
      'cmd.exe',
      ['/d', '/s', '/c', `"start "Claude" cmd.exe /d /s /k ""%MOIDA_CLAUDE%" setup-token""`],
      {
        env: { ...this.env(cli), MOIDA_CLAUDE: cli.file },
        stdio: 'ignore',
        windowsHide: true,
        windowsVerbatimArguments: true,
      },
    );
    return new Promise((resolve) => {
      child.once('error', () => resolve(false));
      child.once('exit', (code) => resolve(code === 0));
    });
  }

  private env(cli: FoundCli): Record<string, string> {
    const kept = Object.entries(process.env).filter(
      (e): e is [string, string] => e[1] !== undefined && !ClaudeTokenLogin.DROPPED.test(e[0]),
    );
    const env = Object.fromEntries(kept.filter(([k]) => k.toUpperCase() !== 'PATH'));
    return { ...env, PATH: cli.pathFor(process.env.PATH), TERM: 'xterm-256color' };
  }
}
