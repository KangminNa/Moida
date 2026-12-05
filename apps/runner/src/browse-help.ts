import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BrowseJob } from './browse-job';
import type { AskedApproval } from './browse-login';
import type { BrowserPages, BrowserTab } from './browser-page';
import type { BrowserStop } from './browser-stop';
import type { HelpCalls } from './help-calls';
import { ServerUnreachable, ToolRefused } from './mcp-client';
import { OriginRule } from './origin-rule';

// 같이 하기 (2026-11-30, 사용자 승인): 사이트 일의 AI가 막혔거나 사람이 골라야 할 때 help({ reason, ask })로 멈추면
// 러너(AI 없음)가 그 탭을 남기고(BrowseStage의 keepTab) 화면 · 까닭 · 물음을 서버에 적은 뒤(browser_help_needed)
// 같이 하기 결재(browser.site.help, 대상 browser_site)를 준비한다. 관리자는 대화 카드의 화면(그 탭)에서 직접 돕는다.
//   "이어서 하기"(수정 요청) → 같은 작업이 관리자의 말과 함께 다시 대기열로. 다음 실행은 남긴 탭에서 이어 간다 (browser_job의 helped)
//   "내가 마칠게요"(승인) → 작업이 끝난다. 30분 동안 답이 없으면 서버가 실패로 끝내고 러너는 남긴 탭을 닫는다 (JobTabs.HELP_MS)
// 기다리는 동안 브라우저 자리 · 일 전용 관문은 놓는다 (다른 사이트 일이 돌 수 있게). 탭 하나만 남는다
export class BrowseHelp {
  static readonly ACTION = 'browser.site.help';

  constructor(
    /** 러너의 기기 토큰으로 부르는 browser_help_needed */
    private readonly helps: HelpCalls,
    private readonly pages: BrowserPages,
    private readonly taskId: string,
  ) {}

  /** 멈춘 탭의 화면을 남기고 결재를 준비한다. 서버가 거절하거나 닿지 않으면 실패로 끝낼 까닭 */
  async announce(
    stop: BrowserStop,
    tab: BrowserTab | null,
    signal: AbortSignal,
  ): Promise<{ approval: AskedApproval; line: string } | { error: string }> {
    const help = stop.help as NonNullable<BrowserStop['help']>;
    if (tab === null)
      return { error: `멈춘 페이지의 탭을 찾지 못했어요 (같이 하기: ${help.reason})` };
    try {
      const image = await this.pages.shot(tab, signal);
      const target = await this.helps.needed(this.taskId, {
        url: stop.pageUrl,
        title: tab.title,
        image,
        tabId: tab.id,
        reason: help.reason,
        ask: help.ask,
      });
      return {
        approval: {
          requestId: `browser-help:${target.helpId}`,
          action: BrowseHelp.ACTION,
          targetKind: 'browser_site',
          targetId: target.siteId,
          targetVersion: target.siteVersion,
          note: `같이 하기: ${help.reason}${help.ask ? ` · 물음: ${help.ask}` : ''}`,
        },
        line: `같이 하기로 멈췄어요: ${help.reason} (${target.siteName})`,
      };
    } catch (error) {
      if (!(error instanceof ToolRefused || error instanceof ServerUnreachable)) throw error;
      return { error: `같이 하기를 남기지 못했어요: ${error.message}` };
    }
  }

  /** 이 화면 (B3)의 탭이 없거나 사이트 밖으로 옮겼을 때 */
  static readonly MISSED = '가리킨 탭을 찾지 못해 새 탭에서 해요';

  /**
   * 앞 실행이 남긴 탭에서 이어 간다 (승인 뒤 파일을 넣은 탭 · 같이 하기의 탭): 관문이 허락할 탭 id와,
   * 같이 하기에서 왔으면 그 탭의 지금 화면(seen)
   */
  static async reuse(
    pages: BrowserPages,
    tabs: readonly BrowserTab[],
    plan: BrowseJob,
    dir: string | null,
    signal: AbortSignal,
  ): Promise<{ keep: string | null; url: string | null; missed: boolean }> {
    const { uploaded, helped, here } = plan;
    const kept = tabs.find((t) => t.id === (uploaded?.tabId ?? helped?.tabId));
    if (!kept) {
      // 이 화면 (B3): 관리자가 보던 탭이 아직 있고 사이트의 출처면 그 탭에서 (없으면 새 탭, 알린다)
      const origins = plan.site?.origins ?? [];
      const pointed = here
        ? tabs.find((t) => t.id === here.tabId && OriginRule.allows(origins, t.url))
        : undefined;
      return { keep: pointed?.id ?? null, url: null, missed: here !== null && !pointed };
    }
    const url =
      helped && dir ? await BrowseHelp.seen(pages, kept, join(dir, 'steps'), signal) : null;
    return { keep: kept.id, url, missed: false };
  }

  /**
   * 이어서 하기로 온 실행의 지금 화면: 단계 화면 폴더(steps)에 한 장 남긴다 (AI가 먼저 보고, 작업 화면으로도 올라간다).
   * 지시문 helped에 쓸 "지금 주소 (화면 파일)"을 돌려준다
   */
  static async seen(
    pages: BrowserPages,
    tab: BrowserTab,
    steps: string,
    signal: AbortSignal,
  ): Promise<string> {
    const image = await pages.shot(tab, signal);
    if (image === null) return tab.url;
    const file = join(steps, '000-helped.jpg');
    await writeFile(file, Buffer.from(image, 'base64'));
    return `${tab.url} (지금 화면: ${file})`;
  }
}
