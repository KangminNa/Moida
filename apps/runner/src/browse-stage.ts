import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApprovalAsk } from './approval-ask';
import { BrowseHelp } from './browse-help';
import type { BrowseJob } from './browse-job';
import { type AskedApproval, BrowseLogin } from './browse-login';
import { BrowseRunLog } from './browse-run-log';
import type { BrowserHost } from './browser-host';
import { BrowsePlan } from './browser-mcp';
import { BrowserPages, type BrowserTab } from './browser-page';
import type { BrowserSlot } from './browser-slot';
import type { BrowserStop } from './browser-stop';
import { BrowserUnavailable } from './browser-tabs';
import { CdpGate } from './cdp-gate';
import { ExploreProxy } from './explore-proxy';
import { HelpCalls } from './help-calls';
import { IntegrationExec } from './integration-exec';
import type { Job } from './job';
import { JobTabs } from './job-tabs';
import type { LoginFormRef } from './login-form-ref';
import { ServerUnreachable, ToolRefused } from './mcp-client';
import { MoidaServer } from './moida-server';
import { NetworkTap } from './network-tap';
import { OriginProbe } from './origin-probe';
import { PressLoop } from './press-loop';
import { RunEvent, RunResult } from './progress';
import type { PromptPack } from './prompt-pack';
import type { Redactor } from './redactor';
import { RunEnding } from './run-ending';
import type { RunnerConfig } from './runner-config';
import type { SandboxStage } from './sandbox-stage';
import { SiteBuild } from './site-build';
import { LiveCalls, SiteTurn } from './site-turn';
import type { StageCheck } from './stage-check';
import { StepShots } from './step-shots';
import { StopHold } from './stop-hold';

type Note = (event: RunEvent) => void;

// 브라우저 작업(browse)의 앞뒤 (2차 3단계 서버 브라우저 목표, 2026-11-14). AI는 Playwright MCP로 채우기까지만 하고,
// 마지막 버튼 · 로그인은 러너(AI 없음)가 한다.
//   앞: browser_job으로 어디서 돌지 받는다. 둘러보기면 내부 주소를 막는 프록시를 띄우고(ExploreProxy) 여럿이 함께 돈다.
//       사이트 일이면 브라우저 자리(BrowserSlot)를 잡고 지금 탭을 기억한다. 로그인이 필요하다고 적혀 있으면 AI 없이 로그인 결재로
//   뒤: AI가 단계마다 찍은 화면을 올린다(browser_shot_save). browser-stop.json이 있으면
//       final_click → 그 탭에서 버튼을 다시 찾아 지문 · 화면과 함께 붙잡고(browser_click_hold) 클릭 결재를 올린다
//       login → 로그인 화면을 남기고(browser_login_needed) 로그인 결재를 올린다 ("로그인했어요"면 같은 작업이 처음부터 이어서)
//       click_plan → 누르기 계획을 붙잡고(browser_click_plan) 계획 결재를 올린다. 승인되면 같은 작업이 이어서 돌고, 그 실행에서는
//       AI가 browser_press로 요청한 버튼을 PressLoop가 다시 찾아 누른다 (F2, 2026-11-21)
//       origins → 이 일에서 실제로 막힌 출처(요청 기록 + 확인 로드 OriginProbe)만 사이트에 적고(browser_origins_needed)
//       허용 출처 더하기 결재를 올린다 (2026-11-29)
//       help → 같이 하기 (2026-11-30, BrowseHelp): 그 탭을 남기고 같이 하기 결재를 올린다. 자리 · 관문은 놓고, "이어서 하기"면
//       다음 실행이 그 탭에서 이어 간다 (browser_job의 helped: 관문이 그 탭을 허락하고, 지금 화면을 단계 화면으로 남긴다)
// 결재는 AI가 아니라 러너가 올린다: 지문과 화면이 있어야 승인 뒤에 "같은 버튼"을 확인할 수 있다 (ClickRunner가 누른다).
export class BrowseStage implements SandboxStage {
  private static readonly STOPPING = '러너가 멈춰요';
  private static readonly EXPLORE_STOP =
    '둘러보기에서는 누르거나 출처를 더하지 않아요 (멈춘 자리는 두고 끝내요)';

  readonly workspaceRoom = null;
  readonly needsOutputs = false;
  unreachable = false;
  private plan: BrowseJob | null = null;
  /** 이 일의 자리 (단계 화면 폴더) */
  private dir: string | null = null;
  private proxy: ExploreProxy | null = null;
  /** 잡은 브라우저 자리를 놓는다 (사이트 일만) */
  private free: (() => void) | null = null;
  /** 차례와 화면 알리기 (대화 옆 칸, 사이트 일 · 둘러보기 모두) */
  private turn: SiteTurn | null = null;
  /**
   * AI가 뜨기 전에 열려 있던 탭: AI가 새로 연 탭을 먼저 본다. 끝날 때 이 밖의 탭은 이 일이 연 것이라 닫는다
   * (읽지 못했으면 null: 아무 탭도 닫지 않는다)
   */
  private before: ReadonlySet<string> | null = null;
  /** 승인을 기다리느라 남길 탭 (붙잡은 클릭 · 누르기 계획 · 로그인) */
  private keepTab: string | null = null;
  /** 이 일 전용 CDP 관문 (2026-11-30): Playwright MCP가 이 일의 탭만 보고 붙는다 */
  private gate: CdpGate | null = null;
  /** 요청 기록 (B2): 사이트 일 동안 그 사이트로 가는 API 요청의 모양 */
  private tap: NetworkTap | null = null;
  /** 이 일에서 허용 출처 밖이라 막힌 출처와 횟수 (요청 기록을 뗄 때 남긴다, stop origins가 본다) */
  private blocked: ReadonlyMap<string, number> = new Map();
  /** 막힌 출처의 확인 로드 (요청 기록이 붙기 전 첫 로드의 요청까지) */
  private get probe(): OriginProbe {
    return new OriginProbe(this.config.browserUrl ?? '');
  }
  /** 승인된 누르기 계획이 있는 실행에서 AI가 요청한 버튼을 누르는 고리 */
  private presses: PressLoop | null = null;
  private approval: AskedApproval | null = null;
  /** 같이 하기에서 이어서 온 실행이면 그 탭의 지금 주소 (지시문 helped) */
  private helpedUrl: string | null = null;
  private readonly login: BrowseLogin;

  constructor(
    private readonly job: Job,
    private readonly config: RunnerConfig,
    private readonly server: MoidaServer,
    private readonly slot: BrowserSlot,
    private readonly pages: BrowserPages,
    /** 사이트 일이 연 탭을 끝날 때 닫는다 (2026-11-30) */
    private readonly jobTabs: JobTabs | null = null,
    /** 러너의 믿는 브라우저 연결: 일의 첫 탭을 열고 관문을 그 위에 둔다 (2026-11-30) */
    private readonly host: BrowserHost | null = null,
  ) {
    this.login = new BrowseLogin(server, pages, job.taskId);
  }

  /** 결과 뒤에 올릴 결재가 있는가 (클릭 · 로그인) */
  get awaitsApproval(): boolean {
    return this.approval !== null;
  }

  async prepare(signal: AbortSignal, note: Note, redactor: Redactor): Promise<RunEnding | null> {
    const failed = (error: string) => RunEnding.submit(error, RunResult.failed(error, redactor));
    try {
      this.plan = await this.server.browserJob(this.job.taskId, signal);
    } catch (error) {
      if (signal.aborted) return RunEnding.release(BrowseStage.STOPPING);
      // 도구가 없으면 browser-tabs 플러그인이 동작하지 않는 것이다 (서버가 맡기기 전에 막지만, 그 전에 쌓인 일은 여기로 온다)
      if (error instanceof ToolRefused)
        return failed(
          `어디서 일할지 받지 못했어요: ${error.message}${error.message.includes('도구가 없어요') ? '. 설정 › 플러그인에서 browser-tabs를 켜 주세요' : ''}`,
        );
      if (!(error instanceof ServerUnreachable)) throw error;
      this.unreachable = true;
      return RunEnding.release(`서버에 닿지 못해 돌려줘요: ${error.message}`);
    }
    this.dir = await mkdtemp(join(await realpath(tmpdir()), 'moida-browse-'));
    await mkdir(join(this.dir, 'steps'));
    const { site } = this.plan;
    const turn = new SiteTurn(this.slot, LiveCalls.of(this.config), this.job.taskId);
    this.turn = turn;
    if (site === null) {
      this.proxy = await ExploreProxy.start();
      note(
        new RunEvent(
          RunEvent.READ,
          '둘러보기: 로그인 없는 새 창으로 열어요 (내부 주소는 막혀요)',
          0,
        ),
      );
      // 둘러보기도 대화 옆 칸에 보인다 (2026-12-01): 일이 시작한 뒤 생긴 탭을 이 일이 잡아 알린다. 탭을 못 읽으면 알리지 않는다
      const opened = await this.pages.tabs(signal).catch(() => null);
      if (opened) turn.follow(this.pages, null, new Set(opened.map((t) => t.id)));
      return null;
    }
    // 같은 사이트는 차례로, 사람이 그 사이트를 쓰는 중이면 기다린다 (SiteTurn, 2026-11-30)
    this.free = await turn.take(site.startUrl, signal, note);
    if (this.free === null) return RunEnding.release(BrowseStage.STOPPING);
    note(new RunEvent(RunEvent.READ, `사이트: ${site.name}`, 0));
    try {
      const tabs = await this.pages.tabs(signal);
      this.before = new Set(tabs.map((t) => t.id));
      if (!this.plan.loginNeeded) {
        // code 모드면 관문이 바깥 가로채기를 건다 (browser_run · Playwright MCP 모두 그 관문으로)
        // 승인 뒤 파일을 넣은 탭이 있으면 그 탭에서 이어 간다 (2026-11-30): 관문이 그 탭을 이 일의 탭으로 허락한다
        // 같이 하기에서 "이어서 하기"로 왔으면 남긴 탭에서 (2026-11-30): 사람이 바꾼 화면을 한 장 남겨 AI가 먼저 본다
        const { keep, url } = await BrowseHelp.reuse(this.pages, tabs, this.plan, this.dir, signal);
        this.helpedUrl = url;
        this.gate = await CdpGate.forJob(this.host, this.plan.code ? site.origins : null, keep);
        this.tap = NetworkTap.forJob(this.pages, site.origins, this.gate?.scope.targets ?? null);
        this.tap.start();
        // 관문이 있으면 내가 하기(사람이 쥠)를 관문의 붙잡기로 받는다 (2026-12-01)
        const targets = this.gate?.scope.targets ?? null;
        turn.follow(this.pages, targets, this.before, this.gate?.hold ?? null, note);
        if (this.plan.clickPlan) {
          const tabOf = (url: string, s: AbortSignal) => this.tabOf(url, s);
          this.presses = new PressLoop(
            this.server.presses,
            this.pages,
            this.job.taskId,
            tabOf,
            note,
            site.origins,
          );
          this.presses.start(signal);
        }
        return null;
      }
      // 로그인이 풀려 있다고 적혀 있다: AI를 띄우지 않고 로그인 결재를 바로 올린다 (관리자가 로그인할 탭을 열어 둔다)
      const tab = await this.login.tab(site.startUrl, site.origins, signal);
      this.keepTab = tab.id;
      const url = tab.url || site.startUrl;
      const ending = await this.needLogin(url, tab, signal, note, redactor);
      const asked = ending ?? (await this.requestApproval(signal, redactor));
      return asked ?? RunEnding.quiet('로그인이 필요해 결재를 올렸어요');
    } catch (error) {
      if (!(error instanceof BrowserUnavailable)) throw error;
      this.unreachable = true;
      return RunEnding.release(`브라우저에 닿지 못해 돌려줘요: ${error.message}`);
    }
  }

  /** AI에게 줄 일: 사이트 · 둘러보기 단락(지시문 틀 site)과 Playwright MCP를 띄울 자리 */
  aiJob(prompts: PromptPack): Job {
    const { plan, dir } = this;
    if (plan === null || dir === null) return this.job;
    const site = plan.site;
    const part = prompts.fill('site', {
      explore: site === null,
      name: site?.name ?? null,
      start: site?.startUrl ?? null,
      origins: site?.origins.join(', ') ?? null,
      held: plan.held?.pageUrl ?? null,
      plan: plan.clickPlan?.summary ?? null,
      left: plan.clickPlan?.left ?? null,
      uploaded: plan.uploaded?.line ?? null,
      helped: plan.helped?.line(this.helpedUrl) ?? null,
      code: this.gate?.origins != null,
    });
    const browse = new BrowsePlan(
      site?.origins ?? [],
      join(dir, 'steps'),
      this.proxy?.url ?? null,
      this.gate?.url ?? null,
      this.gate?.origins != null ? BrowseRunLog.files(dir) : null,
    );
    const build = plan.build ? `\n\n${SiteBuild.part(prompts, plan.build)}` : '';
    return this.job.withBrowse(browse, part + build);
  }

  /** 하네스의 검사가 없다 (사이트 도구 굳히기의 시험은 finish에서 SiteBuild가) */
  async check(): Promise<StageCheck[]> {
    return [];
  }

  async finish(
    summary: string,
    _checks: readonly StageCheck[],
    signal: AbortSignal,
    note: Note,
    redactor: Redactor,
    workDir = '',
  ): Promise<RunEnding> {
    const failed = (error: string) => RunEnding.submit(error, RunResult.failed(error, redactor));
    await this.presses?.stop();
    this.presses = null;
    if (this.dir)
      await new StepShots(this.server, this.job.taskId).ship(join(this.dir, 'steps'), signal, note);
    if (this.dir) await BrowseRunLog.ship(this.dir, note);
    // 관문의 바깥 가로채기가 막은 것도 합친다 (code 모드: 탭 이동 · 새 탭 포함, 2026-11-30)
    const gated = this.gate?.blocked();
    if (this.tap)
      this.blocked = await this.tap.ship(this.server.siteTools, this.job.taskId, note, gated);
    this.tap = null;
    // 사이트 도구 굳히기: 남긴 파일로 시험을 돌려 채점받는다. 통과하면 읽기 도구는 서버가 바로 켜고, 그 밖은 켜기 결재 (SiteBuild)
    if (this.plan?.build && this.plan.site) {
      const exec = new IntegrationExec(this.config.browserUrl ?? '', this.host);
      const build = new SiteBuild(this.server.siteTools, exec, this.job.taskId);
      const built = await build.finish(
        this.plan.build,
        this.plan.site,
        workDir,
        signal,
        note,
        redactor,
      );
      this.approval = built.approval;
      return built.ending;
    }
    const done = RunEnding.submit('끝났어요', RunResult.done(summary, redactor));
    const read = await BrowseRunLog.stopOrProblem(workDir, this.dir);
    if (read !== null && 'problem' in read)
      return failed(`멈춘 자리를 읽지 못했어요: ${read.problem}`);
    const stop: BrowserStop | null = read;
    const site = this.plan?.site ?? null;
    if (stop === null) return done;
    // 사람이 해야 하는 화면: 사이트 일이면 AI가 연 탭을, 둘러보기면 유지 프로필에 같은 주소를 열어 (등록 없이, 2026-11-19)
    if (stop.kind === 'login') {
      const origin = new URL(stop.pageUrl).origin;
      const tab = site
        ? await this.tabOf(stop.pageUrl, signal)
        : await this.login.tab(stop.pageUrl, [origin], signal).catch(() => null);
      this.keepTab = tab?.id ?? null;
      const asked = this.needLogin(
        stop.pageUrl,
        tab,
        signal,
        note,
        redactor,
        stop.reason,
        stop.form,
      );
      return (await asked) ?? done;
    }
    if (site === null) {
      // 둘러보기의 창은 일이 끝나면 사라져 함께 볼 탭이 없다: 막힌 까닭을 실패로 알린다 (대표가 사이트 일로 다시 맡긴다)
      if (stop.kind === 'help') return failed(`둘러보기에서 막혔어요: ${stop.help?.reason ?? ''}`);
      note(new RunEvent(RunEvent.ERROR, BrowseStage.EXPLORE_STOP, 0));
      return done;
    }
    // 같이 하기는 러너의 기기 토큰으로 남긴다 (browser_help_needed, StopHold.help)
    const { serverUrl } = this.config;
    const helps = HelpCalls.of(this.config);
    const hold = new StopHold(
      this.server,
      this.pages,
      this.job.taskId,
      serverUrl,
      undefined,
      helps,
    );
    // 승인 뒤에 쓸 탭: 붙잡은 클릭은 그 탭에서 누르고, 누르기 계획은 이어서 도는 실행이 그 탭을 다시 찾는다
    const tab = stop.kind === 'origins' ? null : await this.tabOf(stop.pageUrl, signal);
    const seen = () => this.probe.withSeen(this.blocked, stop, site.origins, signal);
    const held = await hold.any(stop, tab, signal, site.origins, seen);
    if ('error' in held) return failed(held.error);
    this.keepTab = tab?.id ?? null;
    this.approval = held.approval;
    note(new RunEvent(RunEvent.WRITE, held.line, 0));
    return done;
  }

  /** 붙잡은 클릭 · 로그인 필요의 결재를 작업 토큰으로 올린다. 올리면 null, 못 올리면 실패로 끝낼 그 끝 */
  async requestApproval(signal: AbortSignal, redactor: Redactor): Promise<RunEnding | null> {
    if (this.approval === null || signal.aborted) return null;
    return ApprovalAsk.raise(this.config.mcpUrl, this.job.runToken, this.approval, redactor);
  }

  async close(): Promise<void> {
    // 화면 알리기를 멈춘다. 같이 하기로 멈췄으면 옆 칸이 결재 기한 동안 남게 help로 (2026-12-01)
    const helping = this.approval?.action === BrowseHelp.ACTION;
    await this.turn?.end(helping ? 'help' : 'done');
    this.turn = null;
    await this.presses?.stop();
    this.presses = null;
    this.tap?.stop();
    this.tap = null;
    await this.gate?.close();
    this.gate = null;
    // 이 일이 연 탭을 닫는다 (성공 · 실패 · 시간 초과 · 취소 모두, 자리를 놓기 전에). 승인을 기다리는 탭 하나만 남긴다.
    // 사이트 일만: 둘러보기의 탭은 Playwright MCP가 끝나면 빈 컨텍스트째 사라진다. 닫지 못해도 일은 그대로
    const { jobTabs, before } = this;
    if (jobTabs && before !== null && this.free !== null) {
      this.before = null;
      const keep = this.approval !== null ? this.keepTab : null;
      // 같이 하기로 남기는 탭은 기한(JobTabs.HELP_MS)이 짧다
      const ttl = this.approval?.action === BrowseHelp.ACTION ? JobTabs.HELP_MS : JobTabs.KEEP_MS;
      await jobTabs.settle(this.job.taskId, before, keep, ttl).catch(() => 0);
    }
    this.free?.();
    this.free = null;
    await this.proxy?.close();
    this.proxy = null;
    if (this.dir) await rm(this.dir, { recursive: true, force: true });
  }

  /** 로그인 화면을 남기고 로그인 결재를 준비한다 (BrowseLogin). 남기지 못하면 실패로 끝낼 그 끝 */
  private async needLogin(
    url: string,
    tab: BrowserTab | null,
    signal: AbortSignal,
    note: Note,
    redactor: Redactor,
    reason: string | null = null,
    form: LoginFormRef | null = null,
  ): Promise<RunEnding | null> {
    const asked = await this.login.announce(url, tab, signal, reason, form);
    if ('error' in asked)
      return RunEnding.submit(asked.error, RunResult.failed(asked.error, redactor));
    this.approval = asked.approval;
    note(new RunEvent(RunEvent.WRITE, asked.line, 0));
    return null;
  }

  /** 멈춘 주소의 탭. AI가 새로 연 탭을 먼저, 없으면 같은 주소의 탭, 그래도 없고 새 탭이 하나뿐이면 그 탭 */
  private async tabOf(url: string, signal: AbortSignal): Promise<BrowserTab | null> {
    const tabs = await this.pages.tabs(signal).catch(() => []);
    const want = BrowserPages.withoutHash(url);
    const same = (t: BrowserTab) => BrowserPages.withoutHash(t.url) === want;
    const fresh = tabs.filter((t) => !this.before?.has(t.id));
    return fresh.find(same) ?? tabs.find(same) ?? (fresh.length === 1 ? (fresh[0] ?? null) : null);
  }
}
