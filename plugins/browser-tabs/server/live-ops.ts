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
import type { LiveBrowser, LivePatch, LiveStep, StepKind, TabOwner } from './live';
import { LiveJobView, LiveListView } from './live-views';
import { BrowserScreenGateway } from './screen.gateway';

// 대화 옆 칸 화면 · 탭의 주인 (2026-11-30, 2026-12-03 탭 주인 하나). 값은 서버 메모리(LiveBrowser)에만 있고 표를 쓰지 않는다.
// 2026-12-01: 둘러보기 일도 알리고, 같이 하기(help) · 내가 하기 · 바뀌면 바로 알리는 흘려보내기(screen/live/stream)

type LiveInput = LivePatch & { taskId: string };

const STEPS: readonly StepKind[] = ['read', 'look', 'click', 'type', 'scroll', 'navigate'];

/** 단계: 종류와 누른 자리(CSS px)만 읽는다. 다른 칸은 버린다 (원칙 8: 글이 실려 와도 남기지 않는다) */
function stepOf(f: RequestFields, raw: unknown): Omit<LiveStep, 'at'> | null {
  if ((raw as Record<string, unknown> | null)?.step === undefined) return null;
  const step = f.nested('step');
  const kind = step.text('kind', 20) as StepKind;
  if (!STEPS.includes(kind)) step.reject('kind', '모르는 단계예요');
  return {
    kind,
    x: step.optionalInteger('x', 0, 100_000),
    y: step.optionalInteger('y', 0, 100_000),
  };
}

/** 읽은 칸이 참인가 (없으면 거짓) */
function flag(f: RequestFields, raw: unknown, key: string): boolean {
  return (raw as Record<string, unknown> | null)?.[key] === undefined ? false : f.boolean(key);
}

/**
 * MCP browser_job_live: 러너(AI 없음)가 도는 브라우저 일(사이트 · 둘러보기)의 지금 탭 ·
 * 끝남 · 같이 하기로 멈춤을 알린다. 답의 held면 관리자가 탭을 쥐고 있다 (러너가 AI의 브라우저 명령을 붙잡는다). 그 작업의 임대를 쥔 러너만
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
        done: flag(f, raw, 'done'),
        help: flag(f, raw, 'help'),
        canHold: flag(f, raw, 'can_hold'),
        step: stepOf(f, raw),
      };
    });
  }

  async run(work: Work, actor: Actor, input: LiveInput): Promise<LiveJobView> {
    await leasedBrowse(work, input.taskId);
    const { taskId, ...patch } = input;
    return new LiveJobView(this.live.report(actor.requireSpace(), taskId, patch));
  }
}

/** GET /api/p/browser-tabs/screen/live: 도는 브라우저 일의 탭과 그 주인 (관리자, 대화 옆 칸) */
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
    return new LiveListView(this.live.list(space));
  }
}

/**
 * 바뀌면 바로 보내는 흘려보내기 (2026-12-01): 처음 한 번, 그 뒤 러너의 알림 · 탭의 주인이 바뀔 때마다.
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
      const view = new LiveListView(this.live.list(this.space));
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
 * POST /api/p/browser-tabs/screen/owner { taskId, owner }: 탭의 주인을 바꾼다 (관리자, 2026-12-03).
 * me(내가 하기): 관리자가 쥔 동안(조작할 때마다 10분) 러너가 AI의 브라우저 명령을 붙잡는다.
 * task(돌려주기): AI가 화면을 다시 읽고 이어 간다. 도는 사이트 일이 아니면 404 (같이 하기는 카드의 이어서 하기로)
 */
export class OwnTab extends Read<{ taskId: string; owner: TabOwner }> {
  readonly name = 'screenOwner';
  readonly allow = Operation.OWNER;

  constructor(private readonly live: LiveBrowser) {
    super();
  }

  input(raw: unknown): { taskId: string; owner: TabOwner } {
    return this.fields(raw, (f) => {
      const owner = f.text('owner', 10);
      if (owner !== 'me' && owner !== 'task') f.reject('owner', 'me · task 가운데 하나예요');
      return { taskId: f.uuid('taskId'), owner: owner === 'me' ? 'me' : 'task' };
    });
  }

  async run(
    _work: Work,
    actor: Actor,
    input: { taskId: string; owner: TabOwner },
  ): Promise<LiveListView> {
    const space = actor.requireSpace();
    if (!this.live.own(space, input.taskId, input.owner))
      throw new NotFound('주인을 바꿀 수 있는 도는 일이 아니에요');
    return new LiveListView(this.live.list(space));
  }
}
