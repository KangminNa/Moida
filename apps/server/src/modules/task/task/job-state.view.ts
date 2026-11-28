import type { TaskRow } from '../task.tables';

// 러너가 작업을 보고 · 끝낼 때 받는 답 (report_progress · submit_result · release_job). 도구의 모양이라 snake_case.
// 빌려 가는 일의 모양(next_jobs)은 job.view.ts

/** 진행 보고의 답 (report_progress). cancelled면 러너가 작업을 멈춘다 */
export class ProgressView {
  constructor(
    private readonly row: Readonly<TaskRow>,
    private readonly cancelled: boolean,
    /** 에이전트가 멈췄는가 (한도를 넘겼거나 주인이 멈춤). 러너는 release_job으로 돌려줄 수 있다 */
    private readonly paused: boolean,
  ) {}

  toJSON() {
    return {
      status: this.row.status,
      cancelled: this.cancelled,
      paused: this.paused,
      lease_until: this.row.lease_until?.toISOString() ?? null,
    };
  }
}

/** submit_result · release_job의 답 */
export class JobStateView {
  constructor(private readonly row: Readonly<TaskRow>) {}

  toJSON() {
    return { task_id: this.row.id, status: this.row.status };
  }
}
