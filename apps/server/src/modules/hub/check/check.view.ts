import type { CheckRow } from '../hub.tables';

/** 사본 하나의 마지막 테스트 (O4c). 한 번도 돌리지 않았으면 last가 null */
export class CheckView {
  constructor(
    private readonly last: Readonly<CheckRow> | null,
    private readonly baseline: Readonly<CheckRow> | null,
    private readonly stale: boolean | null,
  ) {}

  toJSON() {
    return {
      last: this.last && CheckView.line(this.last),
      /** 후보가 시작한 상태에서 돌린 것. 실패한 후보가 있을 때만 */
      baseline: this.baseline && CheckView.line(this.baseline),
      /** 돌린 뒤 코드가 바뀌었는가. 컴퓨터가 꺼져 있어 모르면 null */
      stale: this.stale,
    };
  }

  private static line(r: Readonly<CheckRow>) {
    return {
      id: r.id,
      state: r.state,
      prepare: r.prepare,
      test: r.test,
      commit: r.commit,
      exit: r.exit_code,
      ms: r.ms,
      tail: r.tail,
      testFiles: r.test_files,
      error: r.error,
      updatedAt: r.updated_at.toISOString(),
    };
  }
}
