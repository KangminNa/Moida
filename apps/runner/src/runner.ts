import { AiLogins } from './ai-login';
import { Backoff } from './backoff';
import { BrowseStage } from './browse-stage';
import { BrowserDoorbell } from './browser-doorbell';
import { BrowserHost } from './browser-host';
import { BrowserMcp } from './browser-mcp';
import { BrowserPages } from './browser-page';
import { BrowserSlot } from './browser-slot';
import { BrowserTabs } from './browser-tabs';
import { ClickRunner } from './click-runner';
import { CodeStage } from './code-stage';
import { EngineAdapters } from './engine-adapter';
import type { ExternalMcp } from './external-mcp';
import { HubL2Relay } from './hub-l2-relay';
import { HubTidyRelay } from './hub-tidy-relay';
import { IntegrationExec } from './integration-exec';
import { IntegrationRunner } from './integration-runner';
import type { Job } from './job';
import { JobContext } from './job-context';
import { JobPool } from './job-pool';
import { CliUnavailable, JobRun } from './job-run';
import { JobTabs } from './job-tabs';
import { LiveRuns } from './live-runs';
import { LoginRunner } from './login-runner';
import { AccessDenied, McpClient, ToolRefused } from './mcp-client';
import { MoidaServer } from './moida-server';
import { RunResult } from './progress';
import { PromptPack } from './prompt-pack';
import { QuickModels } from './quick-models';
import { Redactor, RunLog } from './redactor';
import type { RunStop } from './run-stop';
import { RunnerAbility } from './runner-ability';
import type { RunnerConfig } from './runner-config';
import { RunnerGreeting } from './runner-greeting';
import type { SandboxStage } from './sandbox-stage';
import { SigninRun } from './signin-run';
import { TabReader } from './tab-reader';
import { ToolCheckRun } from './tool-check-run';
import { UploadFiles } from './upload-files';

/** 다시 시도해도 소용없음: 토큰이나 설치를 사람이 고쳐야 한다 */
export class RunnerHalted extends Error {}

/** 서버가 기기 토큰을 거절함 (끊겼거나 바뀜). 서버 러너는 연결 값으로 다시 받고, 그 밖의 러너는 멈춘다 */
export class TokenRejected extends RunnerHalted {}

// 러너의 고리: 빈 자리만큼 일을 빌리고(next_jobs의 limit), 일마다 따로 끝까지 처리하고, 자리가 비면 다시 빌린다.
// 동시에 하는 일의 수는 MOIDA_RUNNER_CONCURRENCY (서버 러너 기본 6, 내 컴퓨터 러너 1, 코드 러너 칸은 늘 1. JobPool).
// 서버에 닿지 못하면 간격을 늘려 다시 묻는다. 들어오는 포트 없이 나가는 요청만 쓴다 (객체설계 13장 임대 큐).
// 이 러너가 할 수 있는 것(가진 AI CLI, 웹 로그인, 스스로 가진 로그인)을 next_jobs로 알리면 서버가 할 수 있는 일만 준다:
// 로그인이 없는 도구의 일은 빌렸다 돌려주지 않고 대기열에 남는다. 웹 로그인은 토큰 없이 돈다 (SigninRun).
// 연결 확인은 우선순위가 가장 높아 토큰이 돌아오면 가장 먼저 빌려진다. 러너는 빌리지 않고는 대기열을 볼 수 없다.
export class Runner {
  /** next_jobs가 기다리는 시간. 서버의 NextJobsInput.WAIT_MAX */
  private static readonly WAIT_SECONDS = 25;
  private static readonly BACKOFF_FIRST_MS = 1_000;
  private static readonly BACKOFF_MAX_MS = 60_000;
  /**
   * 일을 빌린 뒤에 토큰을 받지 못했을 때 · 브라우저 작업을 빌렸는데 브라우저에 닿지 못했을 때 (간격이 같다).
   * 돌려준 일이 바로 다시 빌려지므로 쉬지 않으면 빌리고 돌려주기를 되풀이한다
   */
  private static readonly LOGIN_WAIT_FIRST_MS = 5_000;
  private static readonly LOGIN_WAIT_MAX_MS = 120_000;
  /** 코드 작업을 빌렸는데 저장소에 닿지 못했을 때. 돌려준 일이 바로 다시 오므로 쉬어야 한다 */
  private static readonly REPO_WAIT_FIRST_MS = 10_000;
  private static readonly REPO_WAIT_MAX_MS = 300_000;

  private readonly stopper = new AbortController();
  private readonly pollCutter = new AbortController();
  private polling = false;
  /** 브라우저에 닿는지 아직 보지 않은 사이트 일들. 그동안은 브라우저를 알리지 않는다 (닿지 않아 돌려준 일을 곧바로 다시 빌리지 않게) */
  private readonly siteStarting = new Set<Job>();
  /** 지금 하는 실행들: 같은 일을 다시 빌리면 앞 실행이 물러난다 */
  private readonly live = new LiveRuns(this.stopper.signal);
  /** 사람이 고쳐야 해서 멈춘 까닭 (일이나 일 빌리기에서). 도는 일을 모두 돌려준 뒤 run()이 던진다 */
  private halt: RunnerHalted | null = null;
  /**
   * 새 일을 빌리지 않고 쉬는 동안. 돌려준 일은 바로 다시 빌려지므로 쉬지 않으면 빌리고 돌려주기를 되풀이한다.
   * 일마다 겹치면 가장 늦은 때까지
   */
  private hold: Promise<void> = Promise.resolve();
  private readonly backoff = new Backoff(Runner.BACKOFF_FIRST_MS, Runner.BACKOFF_MAX_MS);
  /** next_jobs가 되는 동안에도 늘어나야 해서 backoff와 따로 센다 */
  private readonly loginWait = new Backoff(Runner.LOGIN_WAIT_FIRST_MS, Runner.LOGIN_WAIT_MAX_MS);
  private readonly browserWait = new Backoff(Runner.LOGIN_WAIT_FIRST_MS, Runner.LOGIN_WAIT_MAX_MS);
  private readonly repoWait = new Backoff(Runner.REPO_WAIT_FIRST_MS, Runner.REPO_WAIT_MAX_MS);
  private readonly redactor: Redactor;
  private readonly log: RunLog;
  private readonly server: MoidaServer;
  private readonly logins: AiLogins;
  private readonly ability: RunnerAbility;
  /** 서버 브라우저의 로그인된 프로필을 쓰는 자리: 같은 사이트는 차례로, 다른 사이트는 함께 (BrowserSlot, 2026-11-30) */
  private readonly slot: BrowserSlot;
  private readonly pages: BrowserPages | null;
  /** 사이트 일이 연 탭을 끝날 때 닫고, 승인을 기다리는 탭을 적어 둔다 (BrowseStage · ClickRunner, 2026-11-30) */
  private readonly jobTabs: JobTabs | null;
  /** 러너의 믿는 브라우저 연결 하나 (JobTabs · 일 전용 CDP 관문, 2026-11-30) */
  private readonly host: BrowserHost | null;
  /** Moda 앞의 빠른 모델: 명령 고르기(T8d) · 지난 세션 고르기(C5a). claude가 있는 러너만 */
  private quick: QuickModels | null = null;

  /**
   * tokenOf: 바뀌는 기기 토큰 (Moida 앱 안의 러너, TokenFeed). 없으면 config의 토큰 그대로.
   * pcFor: 일마다 붙일 앱의 로컬 MCP (M3). 앱 밖의 러너는 null
   */
  constructor(
    private readonly config: RunnerConfig,
    tokenOf: (() => string) | null = null,
    pcFor: ((taskId: string) => ExternalMcp | null) | null = null,
  ) {
    const token = config.deviceToken;
    if (!token) throw new RunnerHalted('기기 토큰 없이 러너를 시작할 수 없어요');
    this.redactor = new Redactor([token, ...Object.values(config.ownLogins)]);
    this.log = new RunLog(this.redactor);
    this.server = new MoidaServer(new McpClient(config.mcpUrl, tokenOf ?? token), pcFor);
    this.logins = new AiLogins(this.server, config.ownLogins, EngineAdapters.ownMethodOf);
    this.ability = RunnerAbility.detect(config);
    this.pages = config.browserUrl ? new BrowserPages(config.browserUrl) : null;
    this.host = config.browserUrl
      ? new BrowserHost(config.browserUrl, config.browserDownloads)
      : null;
    this.jobTabs = this.host ? new JobTabs(this.host) : null;
    // 일마다 관문(CdpGate)을 둘 브라우저 호스트가 있어야 다른 사이트를 함께 한다
    this.slot = new BrowserSlot(3, this.host !== null);
  }

  /**
   * 멈추라고 알린다. 돌던 AI CLI를 끄고 일을 돌려준 뒤 run()이 끝난다.
   * 도는 일이 여럿이면 모두 끄고 돌려준다. 기다리는 next_jobs는 끊지 않는다: 끊겨도 서버는 시간이 다 될 때까지 찾다가 없는 러너에게 일을 빌려 주고,
   * 그 일은 임대가 끝날 때까지 15분을 묶인다. 끝까지 받으면 일이 와도 돌려줄 수 있다. 두 번째 stop()은 바로 끊는다.
   */
  stop(): void {
    if (this.stopper.signal.aborted) {
      this.pollCutter.abort();
      return;
    }
    this.stopper.abort();
    if (this.polling) this.log.info('기다리는 요청이 끝나면 멈춰요. 바로 끝내려면 한 번 더');
  }

  /** stop()까지 돈다. 사람이 고쳐야 하는 문제면 RunnerHalted */
  async run(): Promise<void> {
    const stop = this.stopper.signal;
    this.log.info(`러너를 시작했어요: ${this.config.serverUrl}`);
    await RunnerGreeting.sweep(this.config, this.ability, this.log);
    // 브라우저가 있으면 탭 읽기와, 서버 러너면 결재된 클릭(browser-tabs 패키지)을 일과 따로 돌린다.
    // 거기서 토큰이 거절되면 일의 고리도 멈추고, 일의 고리가 끝나면(멈춤 · 오류) 그것들도 끝낸다
    let tabFailure: unknown = null;
    const aside = (error: unknown) => {
      tabFailure = error;
      this.stopper.abort();
      this.pollCutter.abort();
    };
    // 자주 묻는 것은 탭 읽기 하나이고, 그 답이 다른 고리를 깨운다 (BrowserDoorbell, 2026-11-28 정리 B14)
    const { browserUrl } = this.config;
    // 앞 러너가 남긴 탭(승인 대기)의 나가는 길을 잇는다
    await this.host?.wake();
    const bell = new BrowserDoorbell();
    const tabs = browserUrl
      ? new TabReader(this.server, new BrowserTabs(browserUrl), this.log, bell, this.slot)
          .run(stop)
          .catch(aside)
      : null;
    const uploads = new UploadFiles();
    const clicks =
      this.pages && this.ability.browser
        ? new ClickRunner(this.server, this.pages, this.slot, this.log, bell, this.jobTabs, uploads)
            .run(stop)
            .catch(aside)
        : null;
    // 로그인 카드 (2026-11-19): 관리자가 카드의 칸에 넣은 값을 AI 없이 로그인 화면에 넣는다. 결재된 클릭과 같은 러너만
    const logins =
      this.pages && this.host && this.ability.browser
        ? new LoginRunner(this.server.logins, this.pages, this.slot, this.log, this.host, bell)
            .run(stop)
            .catch(aside)
        : null;
    // 사이트 도구 실행 (2026-11-16 MCP 2단계): 브라우저가 있는 러너만, 브라우저 자리를 나눠 쓴다
    const sites =
      this.ability.browser && browserUrl
        ? new IntegrationRunner(
            this.server.siteTools,
            new IntegrationExec(browserUrl, this.host),
            this.slot,
            this.log,
            this.redactor,
            bell,
          )
            .run(stop)
            .catch(aside)
        : null;
    // 허브의 빠른 모델 (T2 2026-12-18): 서버 러너(브라우저가 있는 러너)이고 claude가 있으면 대신 맡는다
    const l2 =
      browserUrl && this.ability.tools.includes('claude')
        ? new HubL2Relay(this.server, PromptPack.read(this.config.skillsDir), this.log)
            .run(stop)
            .catch(aside)
        : null;
    // 명령 책(T8b) · 앱별 사용법(V3b) 정리: 같은 조건 (서버 러너 · claude)
    const tidy =
      browserUrl && this.ability.tools.includes('claude')
        ? HubTidyRelay.both(this.server, this.config.skillsDir, this.log, stop).catch(aside)
        : null;
    try {
      await this.loop(stop);
    } finally {
      this.stopper.abort();
      await Promise.all([tabs, clicks, logins, sites, l2, tidy]);
      this.host?.close();
    }
    if (tabFailure instanceof AccessDenied) throw new TokenRejected(tabFailure.message);
    if (tabFailure) throw new RunnerHalted((tabFailure as Error).message);
    if (this.halt) throw this.halt;
    this.log.info('러너를 멈췄어요');
  }

  /** 빈 자리만큼 일을 빌려 처리하기를 stop까지 되풀이하고, 도는 일이 모두 끝나기(돌려주기)를 기다린다 */
  private async loop(stop: AbortSignal): Promise<void> {
    const pool = new JobPool(this.config.concurrency);
    try {
      while (!stop.aborted) {
        await pool.vacancy(stop);
        await this.hold;
        if (stop.aborted) break;
        await this.lease(pool);
      }
    } finally {
      await pool.drain();
    }
  }

  /** 빈 자리만큼 빌린다. 사이트 일(대상이 있는 브라우저 작업)이 도는 동안은 브라우저를 알리지 않는다 (JobPool) */
  private async lease(pool: JobPool): Promise<void> {
    try {
      this.polling = true;
      const { jobs, concurrency } = await this.server.nextJobs(
        Runner.WAIT_SECONDS,
        pool.free,
        this.pollCutter.signal,
        pool.browserFull(this.slot.size) || this.siteStarting.size > 0
          ? this.ability.withoutBrowser()
          : this.ability,
      );
      this.backoff.reset();
      // 러너 메뉴에서 정한 동시 자리 (없으면 띄울 때의 값). 바뀌면 다음 빌리기부터 (2026-11-20)
      if (pool.resize(concurrency ?? this.config.concurrency))
        this.log.info(`동시에 하는 일: ${pool.size}개까지`);
      for (const job of jobs) {
        const site = job.isBrowse && job.target !== null;
        if (site) this.siteStarting.add(job);
        const work = this.live
          .take(job.taskId, (stop) => this.perform(job, stop))
          .catch((error: unknown) => this.failed(error))
          .finally(() => this.siteStarting.delete(job));
        pool.add(work, site);
      }
    } catch (error) {
      this.failed(error);
    } finally {
      this.polling = false;
    }
  }

  /**
   * 일이나 일 빌리기의 실패. 사람이 고쳐야 하는 것(토큰 · 권한 · CLI)이면 러너를 멈춘다: 도는 일을 모두 돌려준 뒤 run()이 던진다.
   * 아니면 남기고 쉬었다가 다시 빌린다. 멈추는 중의 실패는 무시한다
   */
  private failed(error: unknown): void {
    if (this.stopper.signal.aborted) return;
    if (Runner.fatal(error)) {
      const message = (error as Error).message;
      this.halt =
        error instanceof AccessDenied ? new TokenRejected(message) : new RunnerHalted(message);
      this.stopper.abort();
      this.pollCutter.abort();
      return;
    }
    this.log.info(`다시 시도해요: ${(error as Error).message}`);
    this.pauseLeasing(this.backoff);
  }

  /** 새 일 빌리기를 backoff만큼 쉰다 (돌던 다른 일은 그대로 간다) */
  private pauseLeasing(backoff: Backoff): void {
    const before = this.hold;
    const wait = backoff.wait(this.stopper.signal);
    this.hold = Promise.all([before, wait]).then(() => {});
  }

  private async perform(given: Job, stop: RunStop): Promise<void> {
    let job = given;
    this.log.info(`${job.taskId}: 일을 맡았어요 ${job.heading}`);
    if (job.isAiSignin) {
      const signin = new SigninRun(
        job,
        this.server,
        this.config,
        this.log,
        this.redactor,
        stop.signal,
      );
      return signin.perform();
    }
    if (job.isToolCheck)
      return new ToolCheckRun(job, this.server, this.redactor, this.log, stop.signal).perform();
    if (this.ability.tools.includes('claude')) {
      // 한 번에 끝나는 짧은 동작이면 명령 하나로 끝낸다. 아니면 Moda가 생각하고 계획한다 (막힌 사정을 단락으로 받는다)
      this.quick ??= new QuickModels(this.server, this.logins, this.config.skillsDir, this.log);
      const fast = await this.quick.fastPick.before(job, this.config.mcpUrl, stop.signal);
      if (stop.replaced) return;
      if ('answer' in fast)
        return this.server.submit(job, RunResult.done(fast.answer, this.redactor));
      job = fast.job;
    }
    let stage: SandboxStage | null = null;
    if (job.sandboxed) {
      // 코드 작업은 칸 안에서 셸과 함께 한다 (CodeStage). 칸이 아닌 러너는 서버가 주지 않지만 여기서도 막는다:
      // AI를 띄우지 않고 실패로 끝낸다 (돌려주면 같은 러너가 곧바로 다시 빌려 끝없이 돈다)
      const agent = this.config.agentUser;
      if (!this.ability.sandbox || agent === null) {
        const why = '코드 러너 칸이 아니라서 셸이 필요한 일을 하지 않아요';
        this.log.info(`${job.taskId}: ${why}`);
        return this.server.submit(job, RunResult.failed(why, this.redactor));
      }
      stage = new CodeStage(job, this.config, agent, this.log, this.server);
    }
    if (job.isBrowse) {
      // 브라우저가 꺼졌거나 다시 뜨는 중이면 AI를 띄우지 않고 돌려준다 (실패로 끝내지 않는다)
      const reachable = await BrowserMcp.reachable(this.config.browserUrl);
      if (!reachable) {
        this.log.info(`${job.taskId}: 브라우저에 닿지 못해 돌려줘요`);
        await this.server.release(job, '브라우저에 닿지 못해요. 다시 뜨면 이어서 해요');
        this.pauseLeasing(this.browserWait);
      }
      this.siteStarting.delete(given);
      if (!reachable) return;
      this.browserWait.reset();
      // 어디서 일할지 받고 마지막 버튼 · 로그인을 러너가 맡는다 (BrowseStage)
      stage = new BrowseStage(
        job,
        this.config,
        this.server,
        this.slot,
        this.pages as BrowserPages,
        this.jobTabs as JobTabs,
      );
    }
    const login = await this.logins.forJob(job);
    await new JobRun(
      await JobContext.before(job, this.config.mcpUrl, stop.signal, this.quick?.chooser),
      login,
      this.server,
      this.config,
      this.log,
      this.redactor,
      stop,
      stage,
    ).perform();
    if (login.token === null) this.pauseLeasing(this.loginWait);
    else this.loginWait.reset();
    if (stage?.unreachable) this.pauseLeasing(this.repoWait);
    else if (stage) this.repoWait.reset();
  }

  private static fatal(error: unknown): boolean {
    return (
      error instanceof AccessDenied ||
      error instanceof CliUnavailable ||
      (error instanceof ToolRefused && error.code === 'forbidden')
    );
  }
}
