import { randomUUID } from 'node:crypto';
import { BrowseHelp } from './browse-help';
import type { AskedApproval } from './browse-login';
import { type BrowserPages, type BrowserTab, ButtonProblem, type HeldButton } from './browser-page';
import type { BrowserStop } from './browser-stop';
import { BrowserUnavailable, TabUnreadable } from './browser-tabs';
import type { HelpCalls } from './help-calls';
import { ServerUnreachable, ToolRefused } from './mcp-client';
import type { MoidaServer } from './moida-server';
import { OriginGroups } from './origin-groups';
import { OriginRule } from './origin-rule';
import { UploadFiles, UploadRefused } from './upload-files';

/** 붙잡은 결과: 올릴 결재와 실행 기록 한 줄, 또는 실패로 끝낼 까닭 */
export type HoldOutcome = { approval: AskedApproval; line: string } | { error: string };

// AI가 멈춘 자리를 러너(AI 없음)가 붙잡아 결재를 준비한다 (BrowseStage에서 뗌, 2026-11-21). 결재는 AI가 아니라 러너가 올린다:
//   final_click → 그 탭에서 버튼을 다시 찾아 지문 · 화면과 함께 붙잡는다(browser_click_hold). 승인되면 ClickRunner가 누른다
//   click_plan → 누르기 계획(무엇을 · 몇 번)을 붙잡는다(browser_click_plan). 승인되면 같은 작업이 이어서 돌고 PressLoop가 누른다 (F2)
//   origins → AI가 적은 출처 가운데 이 일에서 실제로 막힌 것만(NetworkTap · 관문의 가로채기, 탭 이동이 막힌 것 포함) 골라
//     등록 도메인마다 와일드카드로 묶어(OriginGroups) 사이트에 적고(browser_origins_needed) 허용 출처 더하기 결재를 준비한다
//     (2026-11-29, 묶기 2026-11-30). 승인되면 출처가 더해지고 같은 작업이 이어서 돈다
//   upload → 그 탭에서 파일 칸을 다시 찾아 붙잡고, 올릴 결과물을 이 일의 임대로 받아 두고(같은 대화의 것만, UploadFiles)
//     파일 목록과 함께 붙잡는다(browser_click_hold + files, 2026-11-30). 승인되면 ClickRunner가 그 칸에 넣고 같은 작업이 이어서 돈다
//   help → 같이 하기 (2026-11-30, BrowseHelp): 그 탭의 화면 · 까닭 · 물음을 남기고(browser_help_needed) 같이 하기 결재를 준비한다
export class StopHold {
  /** 클릭 · 계획 결재의 동작 (이름은 1차 그대로: 에이전트의 결재 동작을 옮기지 않게) */
  static readonly PUBLISH_ACTION = 'browser.site.publish';
  /** 허용 출처 더하기의 결재 동작 */
  static readonly ORIGINS_ACTION = 'browser.site.origins';

  constructor(
    private readonly server: MoidaServer,
    private readonly pages: BrowserPages,
    private readonly taskId: string,
    /** 결과물을 받을 서버 주소 (upload만) */
    private readonly serverUrl = '',
    private readonly uploads = new UploadFiles(),
    /** 같이 하기를 남길 러너의 도구 (help만, 2026-11-30) */
    private readonly helps: HelpCalls | null = null,
  ) {}

  /** 멈춤 하나를 종류대로 붙잡는다 (BrowseStage에서). seen: 막힌 출처 (origins만, 확인 로드까지 합친 것) */
  async any(
    stop: BrowserStop,
    tab: BrowserTab | null,
    signal: AbortSignal,
    origins: readonly string[],
    seen: () => Promise<ReadonlyMap<string, number>>,
  ): Promise<HoldOutcome> {
    if (stop.kind === 'click_plan') return this.plan(stop);
    if (stop.kind === 'origins') return this.origins(stop, await seen(), origins);
    if (stop.kind === 'help') return this.help(stop, tab, signal);
    return this.finalClick(tab, stop, signal, origins);
  }

  async finalClick(
    tab: BrowserTab | null,
    stop: BrowserStop,
    signal: AbortSignal,
    /** 사이트의 허용 출처: iframe 안 버튼이면 그 프레임의 출처도 이 안이어야 붙잡는다 (2026-11-30) */
    origins: readonly string[] | null = null,
  ): Promise<HoldOutcome> {
    // 파일 칸 앞의 멈춤도 같은 자리로 온다 (2026-11-30, 승인 뒤 파일 올리기)
    if (stop.kind === 'upload') return this.upload(tab, stop, signal, origins);
    if (tab === null) return { error: '멈춘 페이지의 탭을 찾지 못했어요' };
    let held: HeldButton;
    try {
      const button = stop.button as NonNullable<BrowserStop['button']>;
      held = await this.pages.hold(tab, button, signal, { checks: stop.checks, origins });
    } catch (error) {
      const known = [ButtonProblem, TabUnreadable, BrowserUnavailable].some(
        (t) => error instanceof t,
      );
      if (!known) throw error;
      return { error: `멈춘 버튼을 붙잡지 못했어요: ${(error as Error).message}` };
    }
    try {
      const click = await this.server.holdClick(this.taskId, held, {
        note: stop.note,
        human: stop.human,
      });
      const host = URL.canParse(held.pageUrl) ? new URL(held.pageUrl).host : '';
      return {
        approval: {
          requestId: `browser-click:${click.clickId}`,
          action: StopHold.PUBLISH_ACTION,
          targetKind: 'browser_click',
          targetId: click.clickId,
          targetVersion: click.version,
          note: stop.note ?? `${held.button.role} "${held.button.name}" 앞에서 멈췄어요`,
        },
        line: `마지막 버튼 앞에서 멈췄어요: ${held.button.name} (${host})`,
      };
    } catch (error) {
      if (!(error instanceof ToolRefused || error instanceof ServerUnreachable)) throw error;
      return { error: `버튼을 붙잡지 못했어요: ${error.message}` };
    }
  }

  /** 파일 칸을 붙잡고 올릴 파일을 받아 둔다. 칸 · 파일 · 서버 중 하나라도 안 되면 실패로 끝낼 까닭 */
  async upload(
    tab: BrowserTab | null,
    stop: BrowserStop,
    signal: AbortSignal,
    origins: readonly string[] | null = null,
  ): Promise<HoldOutcome> {
    if (tab === null) return { error: '멈춘 페이지의 탭을 찾지 못했어요' };
    const field = stop.button as NonNullable<BrowserStop['button']>;
    let held: HeldButton;
    try {
      held = await this.pages.hold(tab, field, signal, { field: true, origins });
    } catch (error) {
      const known = [ButtonProblem, TabUnreadable, BrowserUnavailable].some(
        (t) => error instanceof t,
      );
      if (!known) throw error;
      return { error: `파일 칸을 붙잡지 못했어요: ${(error as Error).message}` };
    }
    let staged: { staged: string; files: { name: string }[] } | null = null;
    try {
      const got = await this.uploads.fetch(
        this.server,
        this.serverUrl,
        this.taskId,
        stop.files,
        signal,
      );
      staged = got;
      const click = await this.server.holdClick(this.taskId, held, {
        note: stop.note,
        human: [],
        files: got.files,
      });
      await this.uploads.keep(got.staged, click.clickId);
      const names = got.files.map((f) => f.name).join(', ');
      return {
        approval: {
          requestId: `browser-upload:${click.clickId}`,
          action: StopHold.PUBLISH_ACTION,
          targetKind: 'browser_click',
          targetId: click.clickId,
          targetVersion: click.version,
          note: `파일 올리기: ${field.name} 칸에 ${names}. ${stop.note ?? ''}`.trim(),
        },
        line: `파일 칸 앞에서 멈췄어요: ${field.name} (${got.files.length}개)`,
      };
    } catch (error) {
      if (staged) await this.uploads.drop(staged.staged).catch(() => undefined);
      const known = [UploadRefused, ToolRefused, ServerUnreachable].some((t) => error instanceof t);
      if (!known) throw error;
      return { error: `파일 올리기를 준비하지 못했어요: ${(error as Error).message}` };
    }
  }

  /** 같이 하기: 그 탭의 화면 · 까닭을 남기고 결재를 준비한다 (BrowseHelp) */
  async help(stop: BrowserStop, tab: BrowserTab | null, signal: AbortSignal): Promise<HoldOutcome> {
    if (this.helps === null) return { error: '같이 하기를 남길 수 없는 자리예요' };
    return new BrowseHelp(this.helps, this.pages, this.taskId).announce(stop, tab, signal);
  }

  async plan(stop: BrowserStop): Promise<HoldOutcome> {
    const plan = stop.plan as NonNullable<BrowserStop['plan']>;
    try {
      const held = await this.server.presses.holdPlan(this.taskId, stop.pageUrl, plan);
      const note = `누르기 계획: ${plan.summary} (${plan.count}번)`;
      return {
        approval: {
          requestId: `browser-click-plan:${held.planId}`,
          action: StopHold.PUBLISH_ACTION,
          targetKind: 'browser_click_plan',
          targetId: held.planId,
          targetVersion: held.version,
          note,
        },
        line: note,
      };
    } catch (error) {
      if (!(error instanceof ToolRefused || error instanceof ServerUnreachable)) throw error;
      return { error: `누르기 계획을 붙잡지 못했어요: ${error.message}` };
    }
  }

  /**
   * 막힌 출처: AI가 적은 것과 이 일에서 실제로 막힌 것(blocked)이 겹치는 것만 더해 달라고 한다.
   * 겹치는 것이 없으면 AI의 말만으로는 출처를 더하지 않는다 (실패로 끝내고 막혔던 출처를 알린다)
   */
  async origins(
    stop: BrowserStop,
    blocked: ReadonlyMap<string, number>,
    /** 사이트의 지금 허용 출처: 같은 회사의 하위 도메인이면 와일드카드 한 줄로 묶는다 (2026-11-30) */
    existing: readonly string[] = [],
  ): Promise<HoldOutcome> {
    // AI가 적은 줄(와일드카드 포함)이 덮는, 이 일에서 실제로 막힌 출처만 남는다. 이동 자체가 막힌 것도 센다
    const covered = [...blocked.keys()].filter((b) =>
      stop.origins.some((o) => OriginRule.covers(o, b)),
    );
    if (covered.length === 0) {
      const seen = [...blocked.keys()].slice(0, 5).join(', ') || '없음';
      return {
        error: `이 일에서 막히지 않은 출처라 더하지 않아요: ${stop.origins.join(', ')} (막힌 출처: ${seen})`,
      };
    }
    // 등록 도메인마다 묶는다: 실제로 막힌 주소 → 더할 줄 (OriginGroups)
    const asks = OriginGroups.suggest(covered, existing);
    if (asks.length === 0) return { error: '막힌 출처가 이미 모두 허용돼 있어요' };
    const lines = asks.map((a) => a.line);
    const hosts = asks.flatMap((a) => a.seen).map((o) => new URL(o).host);
    try {
      const site = await this.server.origins.needed(this.taskId, stop.pageUrl, lines);
      const added = site.origins.join(', ');
      return {
        approval: {
          requestId: `browser-origins:${site.siteId}:${randomUUID()}`,
          action: StopHold.ORIGINS_ACTION,
          targetKind: 'browser_site',
          targetId: site.siteId,
          targetVersion: site.siteVersion,
          note: `허용 출처 더하기: ${site.siteName}에 ${added} ← 막힌 주소 ${hosts.join(', ')}. ${stop.note ?? '이 출처가 막혀 화면을 열지 못했어요'}`,
        },
        line: `막힌 출처를 더해 달라고 했어요: ${added}`,
      };
    } catch (error) {
      if (!(error instanceof ToolRefused || error instanceof ServerUnreachable)) throw error;
      return { error: `출처 더하기를 남기지 못했어요: ${error.message}` };
    }
  }
}
