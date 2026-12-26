import { ClaudeTalk } from '../claude-talk';
import type { OwnClaudeView } from '../own-claude';
import type { FoundCli } from '../runner-cli';
import { ClaudeTokenLogin } from './claude-token-login';
import { SetupCli, type SetupCliView } from './setup-cli';
import type { SetupStep } from './setup-step';

/** 앱의 처음 준비 (core → 앱 claude). 토큰은 싣지 않는다 */
export interface ClaudeSetupView extends OwnClaudeView, SetupCliView {
  /** 로그인 중. url은 브라우저가 열리지 않았을 때 누를 주소, window면 터미널 창에서 하는 중 (Windows) */
  readonly signin: { readonly url: string | null; readonly window: boolean } | null;
  readonly check: 'running' | 'ok' | 'failed' | null;
}

export interface ClaudeSetupNeeds {
  /** 토큰을 저장하고 앱의 Moda를 새 로그인으로 다시 띄운다 (AppModa) */
  readonly own: {
    useClaude(token: string | null): OwnClaudeView;
    claudeView(): OwnClaudeView;
    claudeEnv(): NodeJS.ProcessEnv;
  };
  readonly show: (view: ClaudeSetupView) => void;
  /** 이 컴퓨터의 claude를 (새 로그인으로) 쓸 수 있게 됐거나 없게 됐다. installed면 방금 설치했다 */
  readonly changed: (usable: boolean, installed: boolean) => void;
  /** 시험이 바꿔 끼운다 */
  readonly find?: () => FoundCli | null;
  readonly install?: (signal: AbortSignal) => Promise<string | null>;
  readonly login?: Pick<ClaudeTokenLogin, 'run' | 'code' | 'openWindow'>;
  readonly windowed?: boolean;
  readonly answers?: (env: NodeJS.ProcessEnv) => Promise<boolean>;
}

// 처음 준비 (2026-12-26, docs/허브.md): 단추 하나로 Claude Code 설치(없으면) → 로그인 → 실제로 답하는지 확인.
// 이 컴퓨터의 일이라 앱에서만 한다. 콘솔의 AI 계정은 서버의 로그인이다. 모두 사람이 누를 때만 시작한다
export class ClaudeSetup {
  private static readonly ASK_MS = 60_000;
  private signinError: string | null = null;
  private signin: ClaudeSetupView['signin'] = null;
  private check: ClaudeSetupView['check'] = null;
  private halt: AbortController | null = null;
  private readonly cli: SetupCli;
  private readonly login: NonNullable<ClaudeSetupNeeds['login']>;

  constructor(private readonly needs: ClaudeSetupNeeds) {
    this.login = needs.login ?? new ClaudeTokenLogin();
    this.cli = new SetupCli('claude', () => this.show(), needs.find, needs.install);
  }

  /** 앱을 켰다: 있는지 보고 알린다 */
  async open(): Promise<void> {
    this.show();
    await this.look();
  }

  async step(step: SetupStep | null): Promise<void> {
    if (step?.do === 'login') await this.signIn();
    if (step?.do === 'check') await this.ask();
    if (step?.do === 'code' && this.signin && !this.signin.window) this.login.code(step.code);
    if (step?.do === 'cancel') this.stop();
  }

  /** 토큰을 직접 넣기 · 지우기. 넣었으면 답하는지 본다 */
  async use(token: string | null): Promise<void> {
    const before = this.needs.own.claudeView().on;
    const view = this.needs.own.useClaude(token);
    this.signinError = null;
    this.check = null;
    if (view.error === null) this.signin = null;
    this.show();
    if (view.error !== null || (token === null && !before)) return;
    await this.look();
    if (token !== null) await this.ask();
  }

  /** 하던 설치 · 로그인을 멈춘다 (앱 끄기 · 취소) */
  stop(): void {
    this.halt?.abort();
    if (this.signin?.window) {
      this.signin = null;
      this.show();
    }
  }

  private async install(): Promise<FoundCli | null> {
    this.halt = new AbortController();
    const cli = await this.cli.install(this.halt.signal);
    this.halt = null;
    await this.tell(cli, cli !== null);
    return cli;
  }

  /** 단추 하나로: Claude Code가 없으면 설치부터 하고 이어서 로그인한다 */
  private async signIn(): Promise<void> {
    if (this.signin || this.halt) return;
    const cli = this.cli.find() ?? (await this.install());
    if (!cli) return;
    const window = this.needs.windowed ?? ClaudeTokenLogin.windowed;
    this.signinError = null;
    this.signin = { url: null, window };
    this.show();
    if (window) {
      if (await this.login.openWindow(cli)) return;
      this.signin = null;
      this.signinError = '터미널 창을 열지 못했어요';
      this.show();
      return;
    }
    this.halt = new AbortController();
    const { token, error } = await this.login
      .run(
        cli,
        (url) => {
          this.signin = { url, window };
          this.show();
        },
        this.halt.signal,
      )
      .catch(() => ({ token: null, error: '로그인 명령을 실행하지 못했어요' }));
    this.halt = null;
    this.signin = null;
    this.signinError = error;
    if (token) await this.use(token);
    else this.show();
  }

  /** 짧은 질문 하나로 실제로 답하는지 */
  private async ask(): Promise<void> {
    if (this.cli.view().cli !== 'ready' || this.check === 'running') return;
    this.check = 'running';
    this.show();
    const ok = await (this.needs.answers ?? ClaudeSetup.answers)(this.needs.own.claudeEnv());
    this.check = ok ? 'ok' : 'failed';
    this.show();
  }

  private async look(): Promise<void> {
    await this.tell(await this.cli.look(), false);
  }

  private async tell(cli: FoundCli | null, installed: boolean): Promise<void> {
    this.needs.changed(cli !== null && (await this.signedIn(cli)), installed);
  }

  /** 쓸 로그인이 있는가. 이 명령을 모르는 옛 버전이면 있다고 본다 (전처럼 물어보고 안다) */
  private async signedIn(cli: FoundCli): Promise<boolean> {
    if (this.needs.own.claudeView().on) return true;
    const out = await SetupCli.read(cli, ['auth', 'status', '--json']);
    try {
      return (JSON.parse(out ?? '') as { loggedIn?: unknown }).loggedIn !== false;
    } catch {
      return true;
    }
  }

  private show(): void {
    const own = this.needs.own.claudeView();
    this.needs.show({
      ...own,
      error: own.error ?? this.signinError,
      ...this.cli.view(),
      signin: this.signin,
      check: this.check,
    });
  }

  private static async answers(env: NodeJS.ProcessEnv): Promise<boolean> {
    const talk = new ClaudeTalk('haiku', '한국어로 한 낱말만 답한다.', { env });
    try {
      const said = await talk.ask(
        '준비됐으면 "네"라고만 답해 주세요',
        AbortSignal.timeout(ClaudeSetup.ASK_MS),
      );
      return said !== null && said.trim() !== '';
    } finally {
      talk.close();
    }
  }
}
