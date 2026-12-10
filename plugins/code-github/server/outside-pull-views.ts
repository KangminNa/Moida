import type { PullRow } from './tables';

// 바깥 PR을 들인 도구의 답 (MCP, snake_case): 머지 승인(code.pr.merge)에 쓸 PR id · 버전 (2026-12-10, 코드작업.md 9i)

/** code_pr_take의 답: 머지 승인(code.pr.merge)에 쓸 PR id · 버전. own이면 Moida의 코드 작업이 연 PR */
export class PullTakenView {
  constructor(private readonly row: Readonly<PullRow>) {}

  toJSON() {
    const r = this.row;
    return {
      pull_id: r.id,
      version: r.version,
      status: r.status,
      head_sha: r.head_sha,
      own: r.task_id !== null,
    };
  }
}
