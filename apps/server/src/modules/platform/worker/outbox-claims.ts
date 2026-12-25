import type { Database } from '../base/database';
import type { OutboxRow } from '../platform.tables';

export type ClaimedEvent = Pick<
  OutboxRow,
  'id' | 'space_id' | 'topic' | 'payload' | 'attempts' | 'trace_id' | 'done_by'
>;

// 에이전트가 넘길 이벤트를 빌리고 돌려놓는 SQL (OutboxWorker만 쓴다).
// 빌리기는 한 문장으로 최대 LIMIT개를 고르며 다음 시도 시각을 2분 뒤로 미뤄 둔다: 넘기는 동안 신호가 와도 다시 빌리지 않고,
// 에이전트가 죽으면 그때 돌아온다. 뜰 때는 앞 에이전트가 빌린 채 끝난 것을 바로 되돌린다 (recover)
export class OutboxClaims {
  static readonly LIMIT = 50;

  constructor(private readonly db: Database) {}

  /** 때가 된 이벤트를 빌린다. 남긴 차례대로 (UPDATE … RETURNING은 차례를 지키지 않는다) */
  async take(): Promise<readonly ClaimedEvent[]> {
    const rows = await this.db.sql<ClaimedEvent[]>`
      UPDATE platform.outbox o
         SET attempts = o.attempts + 1, next_attempt_at = now() + interval '2 minutes'
       WHERE o.id IN (
         SELECT id FROM platform.outbox
          WHERE processed_at IS NULL AND failed_at IS NULL
            AND (next_attempt_at IS NULL OR next_attempt_at <= now())
          ORDER BY id LIMIT ${OutboxClaims.LIMIT}
          FOR UPDATE SKIP LOCKED)
      RETURNING o.id, o.space_id, o.topic, o.payload, o.attempts, o.trace_id, o.done_by`;
    return [...rows].sort((a, b) => Number(a.id) - Number(b.id));
  }

  /**
   * 앞 에이전트가 빌린 채 끝난 것(배포 · 꺼짐)을 바로 넘길 수 있게 되돌린다. 2분을 기다리면 그사이 온 새 이벤트가 먼저 처리돼
   * 차례가 뒤바뀐다. 에이전트는 하나만 뜨므로 뜰 때 빌려진 것은 모두 앞 에이전트의 것이다. 실패해서 미뤄 둔 것(last_error)은
   * 그 시각을 지킨다
   */
  async recover(): Promise<void> {
    await this.db.sql`
      UPDATE platform.outbox SET next_attempt_at = NULL
       WHERE processed_at IS NULL AND failed_at IS NULL
         AND attempts > 0 AND last_error IS NULL AND next_attempt_at > now()`;
  }

  /** 남은 이벤트 가운데 가장 이른 다음 시도 시각. 남은 것이 없으면 null */
  async nextAttempt(): Promise<Date | null> {
    const [row] = await this.db.sql<Pick<OutboxRow, 'next_attempt_at'>[]>`
      SELECT min(coalesce(next_attempt_at, now())) AS next_attempt_at FROM platform.outbox
       WHERE processed_at IS NULL AND failed_at IS NULL`;
    return row?.next_attempt_at ?? null;
  }
}
