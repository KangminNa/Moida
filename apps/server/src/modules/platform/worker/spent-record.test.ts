import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { SystemActor } from '../base/actor';
import { Database } from '../base/database';
import { SpentRecordService } from './spent-record.service';

// 다 쓴 처리 기록 지우기: 처리한 이벤트 · 요청 번호의 답은 30일 뒤에. 멈춘 이벤트와 아직인 이벤트는 남긴다

const db = new Database();
const SPACE = randomUUID();
after(async () => {
  await db.sql`DELETE FROM platform.outbox WHERE space_id = ${SPACE}`;
  await db.sql`DELETE FROM platform.idempotency WHERE device_id = ${SPACE}`;
  await db.onApplicationShutdown();
});

test('30일이 지난 처리한 이벤트와 요청의 답만 지운다', async () => {
  const now = new Date();
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const event = (topic: string, processed: Date | null, failed: Date | null = null) => db.sql`
    INSERT INTO platform.outbox (space_id, topic, created_at, processed_at, failed_at)
    VALUES (${SPACE}, ${`probe.spent.${topic}`}, ${ago(60)}, ${processed}, ${failed})`;
  await event('old', ago(31));
  await event('recent', ago(29));
  await event('stopped', null, ago(50));
  // 다른 테스트의 에이전트가 가져가지 않게 멀리 미뤄 둔 아직인 이벤트
  await event('waiting', null);
  await db.sql`UPDATE platform.outbox SET next_attempt_at = now() + interval '1 day' WHERE space_id = ${SPACE}`;
  for (const [id, at] of [
    ['old', ago(31)],
    ['recent', ago(29)],
  ] as const)
    await db.sql`INSERT INTO platform.idempotency (device_id, request_id, tool, response, created_at)
      VALUES (${SPACE}, ${id}, 'probe', '{}', ${at})`;

  const records = new SpentRecordService(db);
  await records.purge(new SystemActor(), now);
  await records.purge(new SystemActor(), now);

  const events =
    await db.sql`SELECT topic FROM platform.outbox WHERE space_id = ${SPACE} ORDER BY topic`;
  assert.deepEqual(
    events.map((e) => e.topic),
    ['probe.spent.recent', 'probe.spent.stopped', 'probe.spent.waiting'],
  );
  const requests =
    await db.sql`SELECT request_id FROM platform.idempotency WHERE device_id = ${SPACE}`;
  assert.deepEqual(
    requests.map((r) => r.request_id),
    ['recent'],
  );
});
