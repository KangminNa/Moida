import type { LocalScripts } from './local/local-scripts';
import { PcMcp } from './local/pc-mcp';
import { PcTools } from './local/pc-tools';
import { ModaRunner } from './moda-runner';
import type { RunnerAnswer, RunnerAsk } from './share/context-maker';

// 앱 안의 Moda 한 벌: 러너(M2)와 그 러너가 이 컴퓨터의 손을 부르는 로컬 MCP(M3). 로그인마다 새로 띄운다
export class AppModa {
  readonly files = process.env.MOIDA_HUB_MODA === 'off' ? null : ModaRunner.bundled(__dirname);
  private runner: ModaRunner | null = null;
  private pc: PcMcp | null = null;

  /** live: 앱 안의 Moda가 지금 하는 일 (V2, ModaRunner) */
  constructor(private readonly live: (body: string | null) => void = () => {}) {}

  start(site: string, token: () => Promise<string>, scripts: LocalScripts): void {
    this.stop();
    const runner = new ModaRunner(
      this.files,
      site,
      token,
      (l) => console.error(`[moda] ${l}`),
      undefined,
      undefined,
      this.live,
    );
    this.runner = runner;
    if (this.files) {
      const pc = new PcMcp(new PcTools(scripts));
      this.pc = pc;
      pc.start().then(
        (url) => runner.useLocal(url, pc.secret),
        (error: Error) => console.error(`앱 MCP를 열지 못했어요 (${error.message})`),
      );
    }
    runner.start();
  }

  stop(): void {
    this.runner?.stop();
    this.runner = null;
    void this.pc?.stop();
    this.pc = null;
  }

  useFolders(...args: Parameters<ModaRunner['useFolders']>): void {
    this.runner?.useFolders(...args);
  }

  /** 사람의 질문에 붙일 지난 세션 (F1) */
  context(ask: RunnerAsk): Promise<RunnerAnswer> {
    return this.runner?.context(ask) ?? Promise.resolve({ state: 'failed', text: '' });
  }
}
