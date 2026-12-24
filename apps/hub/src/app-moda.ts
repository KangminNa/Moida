import type { LocalScripts } from './local/local-scripts';
import { PcMcp } from './local/pc-mcp';
import { PcTools } from './local/pc-tools';
import { ModaRunner } from './moda-runner';
import type { OwnClaude, OwnClaudeView } from './own-claude';
import type { RunnerAnswer, RunnerAsk } from './share/context-maker';
import type { ReplyWatches } from './watch/reply-watches';

// 앱 안의 Moda 한 벌: 러너(M2)와 그 러너가 이 컴퓨터의 손을 부르는 로컬 MCP(M3). 로그인마다 새로 띄운다
export class AppModa {
  readonly files = process.env.MOIDA_HUB_MODA === 'off' ? null : ModaRunner.bundled(__dirname);
  private runner: ModaRunner | null = null;
  private pc: PcMcp | null = null;
  private again: (() => void) | null = null;
  private folders: readonly string[] = [];

  /** live: 앱 안의 Moda가 지금 하는 일 (V2, ModaRunner) */
  constructor(
    private readonly live: (body: string | null) => void,
    private readonly claude: OwnClaude,
  ) {}

  /** 내 Claude 로그인 넣기 · 지우기 (O5a). 바뀌면 러너를 새 로그인으로 다시 띄운다 (하던 일은 서버에 돌려준다) */
  useClaude(token: string | null): OwnClaudeView {
    if (this.claude.set(token)) this.again?.();
    return this.claude.view();
  }

  claudeView(): OwnClaudeView {
    return this.claude.view();
  }

  start(
    site: string,
    token: () => Promise<string>,
    scripts: LocalScripts,
    watches?: ReplyWatches,
  ): void {
    this.stop();
    watches?.attach(scripts);
    this.again = () => this.start(site, token, scripts, watches);
    const runner = new ModaRunner(
      this.files,
      site,
      token,
      (l) => console.error(`[moda] ${l}`),
      undefined,
      undefined,
      this.live,
      () => this.claude.env(),
    );
    runner.useFolders(this.folders);
    this.runner = runner;
    if (this.files) {
      const pc = new PcMcp(new PcTools(scripts, watches));
      this.pc = pc;
      pc.start().then(
        (url) => runner.useLocal(url, pc.secret),
        (error: Error) => console.error(`앱 MCP를 열지 못했어요 (${error.message})`),
      );
    }
    runner.start();
  }

  stop(): void {
    this.again = null;
    this.runner?.stop();
    this.runner = null;
    void this.pc?.stop();
    this.pc = null;
  }

  useFolders(folders: readonly string[]): void {
    this.folders = folders;
    this.runner?.useFolders(folders);
  }

  /** 사람의 질문에 붙일 지난 세션 (F1) */
  context(ask: RunnerAsk): Promise<RunnerAnswer> {
    return this.runner?.context(ask) ?? Promise.resolve({ state: 'failed', text: '' });
  }
}
