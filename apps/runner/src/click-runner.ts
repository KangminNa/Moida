import { Backoff, pause } from './backoff';
import type { ApprovedClick } from './browse-job';
import type { BrowserDoorbell } from './browser-doorbell';
import type { BrowserPages, PressResult } from './browser-page';
import { BrowserSlot } from './browser-slot';
import { BrowserUploads } from './browser-upload';
import type { JobTabs } from './job-tabs';
import { AccessDenied, ServerUnreachable, ToolRefused } from './mcp-client';
import type { MoidaServer } from './moida-server';
import type { RunLog } from './redactor';
import { UploadFiles } from './upload-files';

// 결재된 클릭의 러너 쪽 (2차 3단계, 2026-11-14). 서버 브라우저가 있는 서버 러너만 돈다. 작업 대기열과 따로 돈다:
// 승인된 클릭은 임대가 없다 (작업은 결과를 기다린다). 이 러너가 붙잡은 클릭만 browser_click_next로 받는다.
// 브라우저 자리(BrowserSlot)를 잡고, 같은 탭 · 주소 · 지문인지 다시 본 뒤에만 누르고(BrowserPages.press) 결과를 남긴다.
// 다르면 누르지 않는다 (changed: 작업은 실패로 끝나고 관리자가 콘솔 화면에서 직접 한다). 많아야 한 번 누른다:
// 누르는 중에 러너가 멈추면 서버가 2분 뒤 unknown으로 닫고 다시 누르지 않는다. 로그에는 클릭 id와 호스트만 남긴다.
export class ClickRunner {
  /** 누를 것이 없을 때 다시 묻는 간격 */
  static readonly IDLE_MS = 5_000;
  /** 패키지가 꺼져 있을 때 (도구가 없을 때) 다시 묻는 간격 */
  static readonly OFF_MS = 300_000;
  /** 결과를 남기지 못했을 때 다시 보내는 횟수 (넘으면 서버가 2분 뒤 unknown으로 닫는다) */
  private static readonly SAVE_TRIES = 5;
  private readonly backoff = new Backoff(5_000, 300_000);
  private off = false;

  constructor(
    private readonly server: MoidaServer,
    private readonly pages: BrowserPages,
    private readonly slot: BrowserSlot,
    private readonly log: RunLog,
    /** 탭 읽기가 꺼낼 것이 있다고 알려 줄 때 깨운다 (없으면 IDLE_MS마다 묻는다, 2026-11-28 정리 B14) */
    private readonly doorbell: BrowserDoorbell | null = null,
    /** 사이트 일이 남겨 둔 탭 (누르고 결과 화면까지 끝나면 닫는다, 2026-11-30) */
    private readonly jobTabs: JobTabs | null = null,
    /** 승인 뒤 올릴 파일을 받아 둔 자리 (2026-11-30) */
    private readonly uploads = new UploadFiles(),
  ) {}

  /** stop까지 돈다. 토큰이 거절되면 AccessDenied를 그대로 던진다 (러너가 다시 연결한다) */
  async run(stop: AbortSignal): Promise<void> {
    while (!stop.aborted) {
      try {
        const click = await this.server.nextClick(stop);
        if (this.off) this.log.info('결재된 클릭을 다시 받아요');
        this.off = false;
        this.backoff.reset();
        if (click) await this.press(click, stop);
        else
          await (this.doorbell
            ? this.doorbell.wait('clicks', stop)
            : pause(ClickRunner.IDLE_MS, stop));
      } catch (error) {
        if (stop.aborted) break;
        if (error instanceof AccessDenied) throw error;
        if (error instanceof ToolRefused && /도구가 없어요/.test(error.message)) {
          if (!this.off) this.log.info('브라우저 탭 패키지가 꺼져 있어 결재된 클릭을 받지 않아요');
          this.off = true;
          await pause(ClickRunner.OFF_MS, stop);
          continue;
        }
        this.log.info(`결재된 클릭: 다시 시도해요: ${(error as Error).message}`);
        await this.backoff.wait(stop);
      }
    }
  }

  /** 승인된 파일 넣기: 받아 둔 파일로 그 칸에 넣고, 넣었든 아니든 받아 둔 파일은 지운다 */
  private async upload(
    click: ApprovedClick,
    names: readonly string[],
    stop: AbortSignal,
  ): Promise<PressResult> {
    const paths = await this.uploads.paths(click.id, names);
    try {
      if (paths === null)
        return new BrowserUploads(this.pages).missing('받아 둔 파일이 없어요 (러너가 다시 떴어요)');
      return await new BrowserUploads(this.pages).put(click, paths, stop);
    } finally {
      await this.uploads.drop(click.id).catch(() => undefined);
    }
  }

  /** 자리를 잡고 다시 확인한 뒤 누르고, 결과를 남긴다 */
  private async press(click: ApprovedClick, stop: AbortSignal): Promise<void> {
    const free = await this.slot.take(stop, BrowserSlot.keyOf(click.pageUrl));
    if (free === null) return;
    let result: PressResult;
    try {
      if (click.files) result = await this.upload(click, click.files, stop);
      else {
        await this.jobTabs?.pressing(click.tabId).catch(() => undefined);
        result = await this.pages.press(click, stop);
      }
      // 결과 화면까지 끝났으면 탭을 닫는다. 결제 · 본인 인증 화면이거나 바뀌어 누르지 않았으면 사람이 그 탭에서 이어서 한다.
      // 파일을 넣었으면 탭을 남긴다: 같은 작업이 이어서 그 탭에서 다음 단계를 한다
      const finished =
        !click.files && result.outcome === 'clicked' && result.confirm?.state !== 'auth';
      await this.jobTabs?.clicked(click.tabId, finished).catch(() => undefined);
    } finally {
      free();
    }
    const host = URL.canParse(click.pageUrl) ? new URL(click.pageUrl).host : '';
    this.log.info(
      result.outcome === 'clicked'
        ? `결재된 ${click.files ? '파일을 넣었어요' : '클릭을 눌렀어요'}: ${click.id} (${host})`
        : `결재된 ${click.files ? '파일을 넣지' : '클릭을 누르지'} 않았어요: ${click.id} (${host}) — ${result.reason}`,
    );
    for (let tries = 1; ; tries++) {
      try {
        await this.server.saveClick(click, result);
        return;
      } catch (error) {
        if (
          !(error instanceof ServerUnreachable) ||
          tries >= ClickRunner.SAVE_TRIES ||
          stop.aborted
        )
          throw error;
        await this.backoff.wait(stop);
      }
    }
  }
}
