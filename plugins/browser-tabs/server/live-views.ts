import type { LiveJob } from './live';

// 대화 옆 칸 화면의 답 (2026-11-30). 웹이 import type으로 쓰므로 서버 코드(plugin-api)를 가져오지 않는다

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
