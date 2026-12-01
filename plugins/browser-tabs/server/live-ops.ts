import {
  Actor,
  EventStream,
  NotFound,
  Operation,
  Read,
  type RequestFields,
  type StreamEvent,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { leasedBrowse, pageUrlOf } from './job';
import type { LiveBrowser, LivePatch } from './live';
import { LiveJobView, LiveListView } from './live-views';
import { BrowserScreenGateway } from './screen.gateway';

// 대화 옆 칸 화면 · 사람이 쓰는 중 (2026-11-30). 값은 서버 메모리(LiveBrowser)에만 있고 표를 쓰지 않는다.
// 2026-12-01: 둘러보기 일도 알리고, 같이 하기(help) · 내가 하기(hold) · 바뀌면 바로 알리는 흘려보내기(screen/live/stream)

type LiveInput = LivePatch & { taskId: string };

/** 읽은 칸이 참인가 (없으면 거짓) */
function flag(f: RequestFields, raw: unknown, key: string): boolean {
  return (raw as Record<string, unknown> | null)?.[key] === undefined ? false : f.boolean(key);
}

/**
 * MCP browser_job_live: 러너(AI 없음)가 도는 브라우저 일(사이트 · 둘러보기)의 지금 탭 · 사람이 쓰는 중이라 기다리는 사이트 ·
 * 끝남 · 같이 하기로 멈춤을 알린다. 답의 held면 사람이 쥐고 있다 (러너가 AI의 브라우저 명령을 붙잡는다). 그 작업의 임대를 쥔 러너만
 */
export class JobLive extends Read<LiveInput> {
  readonly name = 'jobLive';
  readonly allow = Actor.RUN;

  constructor(private readonly live: LiveBrowser) {
    super();
  }

  input(raw: unknown): LiveInput {
    return this.fields(raw, (f) => {
      const tabId = f.optionalText('tab_id', 100);
      if (tabId && !BrowserScreenGateway.TAB_ID.test(tabId))
        f.reject('tab_id', '맞지 않는 탭 id예요');
      const url = (raw as { page_url?: unknown } | null)?.page_url
        ? pageUrlOf(f, 'page_url')
        : null;
      return {
        taskId: f.uuid('task_id'),
        tabId: tabId ?? null,
        url: url || null,
        waiting: f.optionalText('waiting', 253) ?? null,
        done: flag(f, raw, 'done'),
        help: flag(f, raw, 'help'),
        canHold: flag(f, raw, 'can_hold'),
      };
    });
  }

  async run(work: Work, actor: Actor, input: LiveInput): Promise<LiveJobView> {
    await leasedBrowse(work, input.taskId);
    const { taskId, ...patch } = input;
    return new LiveJobView(this.live.report(actor.requireSpace(), taskId, patch));
  }
}

/** GET /api/p/browser-tabs/screen/live: 도는 브라우저 일의 탭과 사람이 쓰는 중인 사이트 (관리자, 대화 옆 칸) */
export class LiveScreens extends Read<null> {
  readonly name = 'screenLive';
  readonly allow = Operation.OWNER;

  constructor(private readonly live: LiveBrowser) {
    super();
  }

  input(): null {
    return null;
  }

  async run(_work: Work, actor: Actor): Promise<LiveListView> {
    const space = actor.requireSpace();
    return new LiveListView(this.live.list(space), this.live.busy(space));
  }
}

/**
 * 바뀌면 바로 보내는 흘려보내기 (2026-12-01): 처음 한 번, 그 뒤 러너의 알림 · 내가 하기 · 사람이 쓰기 시작함이 바뀔 때마다.
 * 기한이 지나 빠지는 것도 보이게 REFRESH_MS마다 다시 보고, 같으면 보내지 않는다
 */
export class LiveStream extends EventStream {
  static readonly REFRESH_MS = 10_000;
  private sent: string | null = null;

  constructor(
    private readonly live: LiveBrowser,
    private readonly space: string,
  ) {
    super();
  }

  protected async next(signal: AbortSignal): Promise<StreamEvent | null> {
    for (;;) {
      if (signal.aborted) return null;
      const view = new LiveListView(this.live.list(this.space), this.live.busy(this.space));
      const text = JSON.stringify(view);
      if (text !== this.sent) {
        this.sent = text;
        return { event: 'live', data: JSON.parse(text) as object };
      }
      await this.live.changed(signal, LiveStream.REFRESH_MS);
    }
  }
}

/** GET /api/p/browser-tabs/screen/live/stream: 대화 옆 칸이 듣는 흘려보내기 (관리자). 열리지 않으면 웹은 screen/live를 가끔 묻는다 */
export class LiveScreensStream extends Read<null> {
  readonly name = 'screenLiveStream';
  readonly allow = Operation.OWNER;

  constructor(private readonly live: LiveBrowser) {
    super();
  }

  input(): null {
    return null;
  }

  async run(_work: Work, actor: Actor): Promise<LiveStream> {
    return new LiveStream(this.live, actor.requireSpace());
  }
}

/**
 * POST /api/p/browser-tabs/screen/hold { taskId, hold }: 내가 하기(true) · AI에게 넘기기(false) (관리자, 2026-12-01).
 * 사람이 쥔 동안(10분까지) 러너가 AI의 브라우저 명령을 붙잡는다. 도는 사이트 일이 아니면 404
 */
export class HoldJob extends Read<{ taskId: string; hold: boolean }> {
  readonly name = 'screenHold';
  readonly allow = Operation.OWNER;

  constructor(private readonly live: LiveBrowser) {
    super();
  }

  input(raw: unknown): { taskId: string; hold: boolean } {
    return this.fields(raw, (f) => ({ taskId: f.uuid('taskId'), hold: f.boolean('hold') }));
  }

  async run(
    _work: Work,
    actor: Actor,
    input: { taskId: string; hold: boolean },
  ): Promise<LiveListView> {
    const space = actor.requireSpace();
    if (!this.live.hold(space, input.taskId, input.hold))
      throw new NotFound('브라우저를 넘겨받을 수 있는 도는 일이 아니에요');
    return new LiveListView(this.live.list(space), this.live.busy(space));
  }
}

/** POST /api/p/browser-tabs/screen/yield { domain }: 지금 하게 하기 — 그 사이트의 사람이 쓰는 중을 잠시 무시한다 (관리자) */
export class YieldSite extends Read<{ domain: string }> {
  readonly name = 'screenYield';
  readonly allow = Operation.OWNER;

  constructor(private readonly live: LiveBrowser) {
    super();
  }

  input(raw: unknown): { domain: string } {
    return this.fields(raw, (f) => {
      const domain = f.text('domain', 253).toLowerCase();
      if (domain && !/^[a-z0-9.-]+$/.test(domain)) f.reject('domain', '맞지 않는 도메인이에요');
      return { domain };
    });
  }

  async run(_work: Work, actor: Actor, input: { domain: string }): Promise<LiveListView> {
    const space = actor.requireSpace();
    this.live.yieldTo(space, input.domain);
    return new LiveListView(this.live.list(space), this.live.busy(space));
  }
}
