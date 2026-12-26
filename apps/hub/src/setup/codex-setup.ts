import type { FoundCli } from '../runner-cli';
import { CodexLogin, type CodexPrompt } from './codex-login';
import { SetupCli, type SetupCliView } from './setup-cli';
import type { SetupStep } from './setup-step';

/** 앱의 처음 준비에서 Codex 줄 (core → 앱 claude의 codex). 로그인은 싣지 않는다 */
export interface CodexSetupView extends SetupCliView {
  readonly on: boolean;
  readonly error: string | null;
  /** 로그인 중. 주소를 아직 받지 못했으면 url이 null */
  readonly signin: { readonly url: string | null; readonly code: string | null } | null;
  readonly check: 'running' | 'ok' | 'failed' | null;
}

export interface CodexSetupNeeds {
  /** 로그인을 저장하고 앱의 Moda를 다시 띄운다 (AppModa) */
  readonly own: { useCodex(auth: string | null): boolean; readonly codexOn: boolean };
  readonly show: (view: CodexSetupView) => void;
  /** 방금 설치했다 */
  readonly installed: () => void;
  /** 시험이 바꿔 끼운다 */
  readonly find?: () => FoundCli | null;
  readonly install?: (signal: AbortSignal) => Promise<string | null>;
  readonly login?: Pick<CodexLogin, 'run'>;
}

// 처음 준비의 Codex (2026-12-26, docs/허브.md): 단추 하나로 설치(없으면) → 로그인 → 답하는지 확인.
// 확인은 로그인할 때만 한다: 저장한 뒤에는 러너가 그 로그인을 쓰고 있을 수 있어 둘이 함께 쓰면 깨진다
export class CodexSetup {
  private error: string | null = null;
  private signin: CodexSetupView['signin'] = null;
  private check: CodexSetupView['check'] = null;
  private halt: AbortController | null = null;
  private readonly cli: SetupCli;
  private readonly login: Pick<CodexLogin, 'run'>;

  constructor(private readonly needs: CodexSetupNeeds) {
    this.login = needs.login ?? new CodexLogin();
    this.cli = new SetupCli('codex', () => this.show(), needs.find, needs.install);
  }

  async open(): Promise<void> {
    this.show();
    await this.cli.look();
  }

  async step(step: SetupStep): Promise<void> {
    if (step.do === 'login') await this.signIn();
    if (step.do === 'cancel') this.stop();
    if (step.do === 'forget') this.forget();
  }

  /** 하던 설치 · 로그인을 멈춘다 */
  stop(): void {
    this.halt?.abort();
  }

  /** 로그인을 지운다 */
  forget(): void {
    this.stop();
    this.check = null;
    this.error = null;
    if (this.needs.own.codexOn) this.needs.own.useCodex(null);
    this.show();
  }

  private async signIn(): Promise<void> {
    if (this.halt) return;
    this.halt = new AbortController();
    const { signal } = this.halt;
    this.error = null;
    this.check = null;
    try {
      let cli = this.cli.find();
      if (!cli) {
        cli = await this.cli.install(signal);
        if (cli) this.needs.installed();
      }
      if (cli && !signal.aborted) await this.enter(cli, signal);
    } catch {
      this.error = '로그인 명령을 실행하지 못했어요';
    }
    this.halt = null;
    this.signin = null;
    this.show();
  }

  private async enter(cli: FoundCli, signal: AbortSignal): Promise<void> {
    const wait = (prompt: CodexPrompt | null) => {
      this.signin = { url: prompt?.url ?? null, code: prompt?.code ?? null };
      this.show();
    };
    wait(null);
    const checking = () => {
      this.signin = null;
      this.check = 'running';
      this.show();
    };
    const { auth, answered, error } = await this.login.run(cli, wait, checking, signal);
    this.check = null;
    this.error = error;
    if (auth === null || signal.aborted) return;
    if (this.needs.own.useCodex(auth)) this.check = answered ? 'ok' : 'failed';
    else this.error = 'ChatGPT 계정으로 로그인해 주세요';
  }

  private show(): void {
    const { error, signin, check } = this;
    this.needs.show({ ...this.cli.view(), on: this.needs.own.codexOn, error, signin, check });
  }
}
