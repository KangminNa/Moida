import { LiveBrowser, type LiveJob } from './live';

// 대화 옆 칸 화면의 답 (2026-11-30). 웹이 import type으로 쓰므로 서버 코드(plugin-api)를 가져오지 않는다

/** browser_job_live의 답 (러너에게): held면 관리자가 탭을 쥐고 있어 AI의 브라우저 명령을 붙잡는다 (2026-12-01) */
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
      held,
      hold_until: held && this.job.holdUntil ? new Date(this.job.holdUntil).toISOString() : null,
    };
  }
}

/** screen/live · screen/owner · screen/live/stream의 답 (콘솔) */
export class LiveListView {
  constructor(
    private readonly jobs: readonly LiveJob[],
    private readonly now = Date.now(),
  ) {}
  toJSON() {
    return {
      jobs: this.jobs.map((j) => ({
        taskId: j.taskId,
        tabId: j.tabId,
        url: j.url,
        done: j.done,
        /** 같이 하기 결재를 기다린다 (2026-12-01) */
        help: j.help,
        /** 탭의 주인: 일(task) · 관리자(me) (2026-12-03) */
        owner: LiveBrowser.owner(j, this.now),
        /** 내가 하기 · 돌려주기를 누를 수 있다 (관문이 있는 사이트 일, 도는 동안만) */
        canHold: j.canHold && !j.done && !j.help,
        /** 관리자가 쥔 때가 끝나는 시각 (내가 하기 중일 때만) */
        holdUntil:
          LiveBrowser.held(j, this.now) && j.holdUntil ? new Date(j.holdUntil).toISOString() : null,
        /** 지금 단계와 누른 자리(CSS px), 받은 때 (관문이 있는 사이트 일만, 2026-12-05) */
        step: j.step
          ? { kind: j.step.kind, x: j.step.x, y: j.step.y, at: new Date(j.step.at).toISOString() }
          : null,
        /** 이 일을 처음 알린 때 (걸린 시간) */
        startedAt: new Date(j.startedAt).toISOString(),
      })),
    };
  }
}
