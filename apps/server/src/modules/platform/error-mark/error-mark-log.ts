import type { Sql } from '../base/database';
import type { ErrorSightingRow } from './error-sighting.policy';

// 오류 모으기의 쓰기 가운데 부르는 쪽의 연결(트랜잭션)을 받는 것 (SecurityLog처럼): 멈춘 이벤트는 멈추는 트랜잭션에서 함께 남긴다.
// 같은 공간 · 지문이면 한 줄에 횟수 · 마지막 때 · 마지막 문구 · 스택만 올린다.
// 고친(fixed) 오류가 또 나면 open으로 돌리고 round를 올린다: Moda에게 다시 간다.
// 고치는 중(fixing) · 우리 탓 아님(ignored)은 세기만 한다 (PR이 아직 배포되지 않았을 수 있다)
// version은 올리지 않는다: 자주 나는 오류가 관리자 · Moda의 정하기를 막으면 안 된다 (다시 열 때만 올린다)
export class ErrorMarkLog {
  constructor(private readonly sql: Sql) {}

  /** 남긴다 (새 줄 · 세기 · 다시 열기) */
  async note(seen: ErrorSightingRow): Promise<void> {
    const row = { ...seen, space_id: seen.space_id ?? null, stack: seen.stack ?? '' };
    await this.sql`
      INSERT INTO platform.error_marks ${this.sql(row as never)}
      ON CONFLICT ON CONSTRAINT error_marks_one DO UPDATE SET
        count = error_marks.count + 1,
        last_at = now(),
        message = EXCLUDED.message,
        stack = CASE WHEN EXCLUDED.stack <> '' THEN EXCLUDED.stack ELSE error_marks.stack END,
        status = CASE WHEN error_marks.status = 'fixed' THEN 'open' ELSE error_marks.status END,
        round = error_marks.round + (error_marks.status = 'fixed')::int,
        settled_at = CASE WHEN error_marks.status = 'fixed' THEN NULL ELSE error_marks.settled_at END,
        settled_by = CASE WHEN error_marks.status = 'fixed' THEN NULL ELSE error_marks.settled_by END,
        version = error_marks.version + (error_marks.status = 'fixed')::int`;
  }

  /**
   * 고치는 중인 오류 가운데 조용해진 것을 고친 것으로 (배포 뒤 조용함):
   * 고치기 시작한 뒤 프로세스가 새로 떴고(since: 이 프로세스가 뜬 때) 그 뒤로 한 번도 나지 않은 채 quietMs가 지난 것. 고친 수
   */
  async quiet(now: Date, since: Date, quietMs: number): Promise<number> {
    if (now.getTime() - since.getTime() < quietMs) return 0;
    const rows = await this.sql<{ id: string }[]>`
      UPDATE platform.error_marks
         SET status = 'fixed', settled_by = 'system', settled_at = ${now}, version = version + 1
       WHERE status = 'fixing' AND settled_at < ${since} AND last_at < ${since}
      RETURNING id`;
    return rows.length;
  }
}
