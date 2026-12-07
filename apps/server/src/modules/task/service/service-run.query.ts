import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound, ServiceKeyActor } from '../../platform';
import type { ServiceRunRow } from '../task.tables';
import type { ServiceRunWaitInput } from './service-run.input';
import { ServiceRunView } from './service-run.view';

// 바깥 요청 읽기 (docs/바깥연결.md, 2026-12-07): 결과의 원본. 끝나지 않았으면 waitSeconds까지 1초마다 다시 읽는다 (트랜잭션 없이)
@Injectable()
export class ServiceRunQuery extends BaseQuery {
  private static readonly POLL_MS = 1000;

  /** 이 키의 요청 하나 (남의 키 · 없는 요청은 404). 기다리는 요청이면 차례(1이면 다음)를 싣는다 */
  async get(actor: Actor, req: ServiceRunWaitInput): Promise<ServiceRunView> {
    const seat = ServiceKeyActor.require(actor);
    const until = Date.now() + req.waitSeconds * 1000;
    for (;;) {
      const [row] = await this.sql<(ServiceRunRow & { position: number | null })[]>`
        SELECT r.*, CASE WHEN r.status = 'queued' THEN (
          SELECT count(*)::int FROM task.service_runs q
          WHERE q.key_id = r.key_id AND q.status = 'queued' AND (q.created_at, q.id) <= (r.created_at, r.id)
        ) END AS position
        FROM task.service_runs r
        WHERE r.space_id = ${seat.requireSpace()} AND r.key_id = ${seat.keyId} AND r.id = ${req.id}`;
      if (!row) throw new NotFound('없는 요청이에요');
      const open = row.status === 'queued' || row.status === 'running';
      if (!open || Date.now() + ServiceRunQuery.POLL_MS > until)
        return new ServiceRunView(row, row.position);
      await sleep(ServiceRunQuery.POLL_MS);
    }
  }
}
