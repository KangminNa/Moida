import type { TaskRow } from '../task.tables';

// 러너가 작업을 보고 · 끝낼 때 받는 답 (report_progress · submit_result · release_job). 도구의 모양이라 snake_case.
// 빌려 가는 일의 모양(next_jobs)은 job.view.ts

/** 도는 실행에게 전할 말 (ProgressView의 say). hear가 start인 말의 사진은 일과 함께 이미 갔다 */
export type ProgressSay = readonly {
  n: number;
  text: string;
  hear: 'now' | 'start';
  refs: readonly { id: string | null; title: string }[] | null;
}[];

/** 진행 보고의 답 (report_progress). cancelled면 러너가 작업을 멈춘다 */
export class ProgressView {
  constructor(
    private readonly row: Readonly<TaskRow>,
    private readonly cancelled: boolean,
    /** 에이전트가 멈췄는가 (한도를 넘겼거나 주인이 멈춤). 러너는 release_job으로 돌려줄 수 있다 */
    private readonly paused: boolean,
    /** 보고한 실행의 몫이 끝났는가: 다른 실행이 맡는다. 러너는 AI를 끄고 아무것도 제출하지 않는다 (run_id를 보낸 러너에게만) */
    private readonly over: boolean,
    /** 일하는 중에 온 말 가운데 이 실행이 아직 읽지 않은 것 (ChatSays, 2026-12-29). 옛 러너는 넘긴다 */
    private readonly say: ProgressSay,
  ) {}

  toJSON() {
    return {
      status: this.row.status,
      cancelled: this.cancelled,
      paused: this.paused,
      over: this.over,
      say: this.say.map(({ n, text, hear, refs }) => ({
        n,
        text,
        ...(hear === 'now' && refs ? { photos: refs.map(({ id, title }) => ({ id, title })) } : {}),
      })),
      // 다른 실행의 임대는 알리지 않는다
      lease_until: this.over ? null : (this.row.lease_until?.toISOString() ?? null),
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
