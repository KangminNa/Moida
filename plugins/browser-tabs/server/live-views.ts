import { LiveBrowser, type LiveJob } from './live';

// 대화 옆 칸 화면의 답 (2026-11-30). 웹이 import type으로 쓰므로 서버 코드(plugin-api)를 가져오지 않는다

/** browser_job_live의 답 (러너에게): held면 사람이 쥐고 있어 AI의 브라우저 명령을 붙잡는다 (2026-12-01) */
export class LiveJobView {
  constructor(
    private readonly job: LiveJob,
    private readonly now = Date.now(),
  ) {}
  toJSON() {
    const held = LiveBrowser.held(this.job, this.now);
    return {
      task_id: this.job.taskId,
      tab_id: this.job.tabId,
      waiting: this.job.waiting,
      held,
      hold_until: held && this.job.holdUntil ? new Date(this.job.holdUntil).toISOString() : null,
    };
  }
}

/** screen/live · screen/yield · screen/hold · screen/live/stream의 답 (콘솔) */
export class LiveListView {
  constructor(
    private readonly jobs: readonly LiveJob[],
    private readonly human: readonly { domain: string; until: number }[],
    private readonly now = Date.now(),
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
        /** 같이 하기 결재를 기다린다 (2026-12-01) */
        help: j.help,
        /** 내가 하기를 누를 수 있다 (관문이 있는 사이트 일, 도는 동안만) */
        canHold: j.canHold && !j.done && !j.help,
        /** 사람이 쥔 때가 끝나는 시각 (내가 하기 중일 때만) */
        holdUntil:
          LiveBrowser.held(j, this.now) && j.holdUntil ? new Date(j.holdUntil).toISOString() : null,
      })),
      human: this.human.map((h) => ({ domain: h.domain, until: new Date(h.until).toISOString() })),
    };
  }
}
