import { Actor, Operation, Read, type Work } from '../../../apps/server/src/plugin-api';
import { leasedBrowse, pageUrlOf } from './job';
import { LiveBrowser, type LiveJob } from './live';
import { BrowserScreenGateway } from './screen.gateway';

// 대화 옆 칸 화면 · 사람이 쓰는 중 (2026-11-30). 값은 서버 메모리(LiveBrowser)에만 있고 표를 쓰지 않는다.

type LiveInput = {
  taskId: string;
  tabId: string | null;
  url: string | null;
  waiting: string | null;
  done: boolean;
};

/**
 * MCP browser_job_live: 러너(AI 없음)가 도는 사이트 일의 지금 탭 · 사람이 쓰는 중이라 기다리는 사이트 · 끝남을 알린다.
 * 대화 옆 칸이 그 일의 탭만 보여 주고, 기다림을 띄운다. 그 작업의 임대를 쥔 러너만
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
        done: (raw as { done?: unknown } | null)?.done === undefined ? false : f.boolean('done'),
      };
    });
  }

  async run(work: Work, actor: Actor, input: LiveInput): Promise<LiveJobView> {
    await leasedBrowse(work, input.taskId);
    const { taskId, ...patch } = input;
    return new LiveJobView(this.live.report(actor.requireSpace(), taskId, patch));
  }
}

/** GET /api/p/browser-tabs/screen/live: 도는 사이트 일의 탭과 사람이 쓰는 중인 사이트 (관리자, 대화 옆 칸) */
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

/** browser_job_live의 답 (러너에게) */
export class LiveJobView {
  constructor(private readonly job: LiveJob) {}
  toJSON() {
    return { task_id: this.job.taskId, tab_id: this.job.tabId, waiting: this.job.waiting };
  }
}

/** screen/live · screen/yield의 답 (콘솔) */
export class LiveListView {
  constructor(
    private readonly jobs: readonly LiveJob[],
    private readonly human: readonly { domain: string; until: number }[],
  ) {}
  toJSON() {
    return {
      jobs: this.jobs.map((j) => ({
        taskId: j.taskId,
        tabId: j.tabId,
        url: j.url,
        waiting: j.waiting,
        waitingSince: j.waitingSince === null ? null : new Date(j.waitingSince).toISOString(),
        done: j.done,
      })),
      human: this.human.map((h) => ({ domain: h.domain, until: new Date(h.until).toISOString() })),
    };
  }
}
