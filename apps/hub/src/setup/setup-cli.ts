import { execFile } from 'node:child_process';
import type { FoundCli } from '../runner-cli';
import { RunnerCli } from '../runner-cli';
import { installCli, installLine, type OwnAi } from './cli-install';

/** 처음 준비의 CLI 하나: 있는가 · 버전 · 설치 */
export interface SetupCliView {
  readonly cli: 'checking' | 'missing' | 'installing' | 'ready';
  readonly version: string | null;
  /** 설치하지 못한 까닭 */
  readonly installError: string | null;
  /** 사람이 터미널에서 직접 설치하는 명령 */
  readonly installLine: string;
}

const TITLES: Readonly<Record<OwnAi, string>> = { claude: 'Claude Code', codex: 'Codex' };

/** 이 컴퓨터의 CLI 하나를 찾고, 없으면 공식 설치 프로그램으로 설치한다 */
export class SetupCli {
  private cli: SetupCliView['cli'] = 'checking';
  private version: string | null = null;
  private installError: string | null = null;

  constructor(
    private readonly ai: OwnAi,
    private readonly show: () => void,
    /** 시험이 바꿔 끼운다 */
    readonly find: () => FoundCli | null = () => RunnerCli.find(ai),
    private readonly installer: (signal: AbortSignal) => Promise<string | null> = (signal) =>
      installCli(ai, signal),
  ) {}

  view(): SetupCliView {
    const { cli, version, installError } = this;
    return { cli, version, installError, installLine: installLine(this.ai) };
  }

  async look(): Promise<FoundCli | null> {
    const cli = this.find();
    const version = cli ? await SetupCli.read(cli, ['--version']) : null;
    this.version = /\d+\.\d[\w.-]*/.exec(version ?? '')?.[0].slice(0, 40) ?? null;
    this.cli = cli ? 'ready' : 'missing';
    this.show();
    return cli;
  }

  /** 설치하고 찾았으면 그것 */
  async install(signal: AbortSignal): Promise<FoundCli | null> {
    this.cli = 'installing';
    this.installError = null;
    this.show();
    const error = await this.installer(signal);
    const cli = this.find();
    this.installError =
      error ?? (cli ? null : `설치는 끝났는데 ${TITLES[this.ai]}를 찾지 못했어요`);
    await this.look();
    return error === null ? cli : null;
  }

  /** 표준 출력. 명령이 실패로 끝나도 답이 적혀 있으면 준다 */
  static read(cli: FoundCli, args: readonly string[]): Promise<string | null> {
    return new Promise((resolve) => {
      execFile(
        cli.bin,
        cli.args(args),
        {
          env: { ...process.env, PATH: cli.pathFor(process.env.PATH) },
          timeout: 15_000,
          windowsHide: true,
        },
        (_error, out) => resolve(out.trim() || null),
      );
    });
  }
}
