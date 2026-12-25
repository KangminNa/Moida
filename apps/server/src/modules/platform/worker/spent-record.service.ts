import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { BaseService } from '../base/base-service';
import type { Sql } from '../base/database';

// 다 쓴 처리 기록 지우기 (2026-12-25, docs/테이블설계.md 9장): 처리한 이벤트(outbox)와 요청 번호의 답(idempotency)은 30일 뒤에 지운다.
// 처리하지 못해 멈춘 이벤트는 관리자가 다시 시도할 수 있게 남긴다. 대화 · 세션 · 결과물 · 승인은 여기서 다루지 않는다
@Injectable()
export class SpentRecordService extends BaseService {
  static readonly KEEP_DAYS = 30;
  /** 한 트랜잭션에서 지우는 줄. 오래 잠그지 않게 나눠 지운다 */
  private static readonly BATCH = 5_000;

  /** 보관 기간이 지난 줄을 지운다. 지운 수 */
  async purge(actor: Actor, now: Date): Promise<number> {
    actor.assertOwnerOrSystem();
    const before = new Date(now.getTime() - SpentRecordService.KEEP_DAYS * 86_400_000);
    const max = SpentRecordService.BATCH;
    const events = await this.drain(
      (tx) => tx`
        DELETE FROM platform.outbox WHERE id IN (
          SELECT id FROM platform.outbox
          WHERE processed_at < ${before} AND failed_at IS NULL LIMIT ${max})`,
    );
    const requests = await this.drain(
      (tx) => tx`
        DELETE FROM platform.idempotency WHERE (device_id, request_id) IN (
          SELECT device_id, request_id FROM platform.idempotency
          WHERE created_at < ${before} LIMIT ${max})`,
    );
    return events + requests;
  }

  private async drain(remove: (tx: Sql) => PromiseLike<{ readonly count: number }>) {
    let total = 0;
    for (;;) {
      const { count } = await this.transaction(async (tx) => remove(tx));
      total += count;
      if (count < SpentRecordService.BATCH) return total;
    }
  }
}
