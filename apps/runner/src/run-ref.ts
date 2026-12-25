// 어느 일의 어느 실행인가 (Job이 이 모양이다). next_jobs가 준 실행 id(run_id)를 보고 · 제출 · 돌려주기 · 올리기에 그대로
// 실어 보내면, 같은 일을 다시 빌려 준 뒤에 늦게 온 앞 실행의 것을 서버가 가린다 (2026-12-24)
export interface RunRef {
  readonly taskId: string;
  /** 실행 id를 주지 않는 옛 서버면 null */
  readonly runId: string | null;
}

/** 도구 입력의 칸 */
export function runArgs(run: RunRef): Readonly<Record<string, string>> {
  return run.runId === null ? { task_id: run.taskId } : { task_id: run.taskId, run_id: run.runId };
}
