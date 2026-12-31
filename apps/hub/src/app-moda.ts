import { type LiveLine, readLive } from './ask/live-line';
import { splitSpent } from './ask/spent';
import type { SiteFlows } from './flow/site-flows';
import type { LocalScripts } from './local/local-scripts';
import { PcMcp } from './local/pc-mcp';
import { PcTools } from './local/pc-tools';
import { type FindFork, ModaRunner, type RunnerFiles, type RunnerSpawn } from './moda-runner';
import { OverlapMail } from './overlap/overlap-mail';
import type { OwnClaude, OwnClaudeView } from './own-claude';
import type { OwnCodex } from './own-codex';
import type { IconTeach } from './page/icon-teach';
import type { RunnerAnswer, RunnerAsk } from './share/context-maker';
import type { DevPages } from './shell/open-shell';
import type { WorkShips } from './ship/work-ships';
import type { ReplyWatches } from './watch/reply-watches';

// 앱 안의 Moda 한 벌: 러너(M2)와 그 러너가 이 컴퓨터의 손을 부르는 로컬 MCP(M3). 로그인마다 새로 띄운다
export class AppModa {
  private runner: ModaRunner | null = null;
  private pc: PcMcp | null = null;
  private again: (() => void) | null = null;
  /** 이번 로그인에서 서버가 이 컴퓨터를 알았는가 */
  private joined = false;
  private folders: readonly string[] = [];
  /** 대화마다 AI에게 알릴 글의 자리 (OverlapMail) */
  private notes: NodeJS.ProcessEnv = {};
  private forkFiles: FindFork = () => [];

  /** live: 앱 안의 Moda가 지금 하는 일 (V2, ModaRunner). 러너가 꺼지면 null */
  constructor(
    private readonly live: (line: LiveLine | null) => void,
    private readonly claude: OwnClaude,
    private readonly codex: OwnCodex,
    /** 함께 실은 러너 (없으면 Moda는 서버가 한다) */
    readonly files: RunnerFiles | null = process.env.MOIDA_HUB_MODA === 'off'
      ? null
      : ModaRunner.bundled(__dirname),
    /** 시험이 바꿔 끼운다 */
    private readonly launch?: RunnerSpawn,
  ) {}

  /** 내 Claude 로그인 넣기 · 지우기 (O5a). 바뀌면 러너를 새 로그인으로 다시 띄운다 (하던 일은 서버에 돌려준다) */
  useClaude(token: string | null): OwnClaudeView {
    if (this.claude.set(token)) this.again?.();
    return this.claude.view();
  }

  claudeEnv(): NodeJS.ProcessEnv {
    return this.claude.env();
  }

  /** 내 Codex 로그인 넣기 · 지우기. 로그인이 아닌 글이면 false */
  useCodex(auth: string | null): boolean {
    const ok = this.codex.set(auth);
    if (ok) this.again?.();
    return ok;
  }

  get codexOn(): boolean {
    return this.codex.on;
  }

  /** 방금 AI CLI를 설치했다: 러너는 켤 때 한 번만 찾으므로 다시 띄운다 */
  renew(): void {
    this.again?.();
  }

  claudeView(): OwnClaudeView {
    return this.claude.view();
  }

  /** 로그인했다. 러너는 만들어만 두고, 서버가 이 컴퓨터를 알면(join) 띄운다 */
  start(
    site: string,
    token: () => Promise<string>,
    scripts: LocalScripts,
    watches?: ReplyWatches,
    flows?: SiteFlows,
    pages?: DevPages,
    ships?: Pick<WorkShips, 'plea'>,
    icons?: Pick<IconTeach, 'taken'>,
  ): void {
    this.stop();
    watches?.attach(scripts);
    this.again = () => {
      const { joined } = this;
      this.start(site, token, scripts, watches, flows, pages, ships, icons);
      if (joined) this.join();
    };
    const runner = new ModaRunner(
      this.files,
      site,
      token,
      (l) => console.error(`[moda] ${l}`),
      this.launch,
      undefined,
      (body) => this.heard(scripts, body),
      () => ({ ...this.claude.env(), ...this.codex.env(), ...this.notes }),
    );
    runner.useFolders(this.folders);
    runner.useForks((session, tool) => this.forkFiles(session, tool));
    this.runner = runner;
    if (this.files) {
      const { shots, live } = pages ?? {};
      const pc = new PcMcp(new PcTools(scripts, watches, flows, shots, ships, icons, live));
      this.pc = pc;
      pc.start().then(
        (url) => runner.useLocal(url, pc.secret),
        (error: Error) => console.error(`앱 MCP를 열지 못했어요 (${error.message})`),
      );
    }
  }

  /**
   * 서버가 이 컴퓨터를 알았다 (welcome). 이때부터 러너가 일을 묻는다: 그 전에 물으면 서버는 어느 컴퓨터의 러너인지 모른다
   * (2026-12-24). 다시 붙을 때마다 불러도 러너는 하나다
   */
  join(): void {
    this.joined = true;
    this.runner?.start();
  }

  /** 러너의 한 줄: O.D에 보이고, 일이 끝났거나 러너가 꺼졌으면 그 일이 돌린 pc_* 스크립트를 멈춘다 (부르던 AI가 없다) */
  private heard(scripts: LocalScripts, body: string | null): void {
    if (body === null) {
      this.live(null);
      scripts.left(null);
      return;
    }
    // 읽지 못한 한 줄은 넘긴다 (앱과 함께 묶인 러너라 모양은 같다)
    const line = readLive(body);
    if (!line) return;
    const { taskId, chatId, state } = line;
    // Moda가 일한 시간에서 이 컴퓨터가 화면을 보고 움직인 시간을 뗀다
    const spent = line.spent?.moda && state !== 'ready';
    const split = spent && line.spent && splitSpent(line.spent, scripts.takeSpent(taskId));
    this.live(split ? { ...line, spent: split } : line);
    if (chatId) scripts.heard(taskId, chatId);
    if (['done', 'failed', 'gone'].includes(state)) scripts.left(taskId);
  }

  stop(): void {
    this.again = null;
    this.joined = false;
    this.runner?.stop();
    this.runner = null;
    void this.pc?.stop();
    this.pc = null;
  }

  useFolders(folders: readonly string[]): void {
    this.folders = folders;
    this.runner?.useFolders(folders);
  }

  /** 터미널에서 연 세션의 파일을 찾아 줄 곳 (5p-7) */
  useForks(find: FindFork): void {
    this.forkFiles = find;
  }

  /** 러너를 띄우기 전에 부른다 */
  useNotes(dir: string): void {
    this.notes = { [OverlapMail.ENV]: dir };
  }

  /** 사람의 질문에 붙일 지난 세션 (F1) */
  context(ask: RunnerAsk): Promise<RunnerAnswer> {
    return this.runner?.context(ask) ?? Promise.resolve({ state: 'failed', text: '' });
  }
}
