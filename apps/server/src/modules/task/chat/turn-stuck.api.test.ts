import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ApiClient, type TestUser } from '../../../testing/api-client';
import { Database } from '../../platform';
import { TurnBudgetJob } from './turn-budget.job';

// 맡을 러너가 없는 대화: 기다리는 동안 까닭을 보이고, 10분이 지나면 까닭과 함께 끝낸다. 서버가 막 켜졌으면 기다린다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  await api.useSiteUrl(owner);
  await api.connectDevice(owner, 'stuck-runner');
});
after(() => api.close());

test('러너가 없으면 까닭이 보이고, 켜진 지 10분이 지난 서버만 까닭과 함께 끝낸다', async () => {
  const before = await db.sql<{ id: string; last_seen_at: Date }[]>`
    SELECT id, last_seen_at FROM task.runners`;
  const seen = (minutes: number) =>
    db.sql`UPDATE task.runners SET last_seen_at = now() - make_interval(mins => ${minutes})`;
  const made = await api.request('POST', '/api/chats', owner, {
    requestId: randomUUID(),
    message: '러너를 기다리는 일',
  });
  assert.equal(made.status, 201, made.text);
  const turn = async (): Promise<Json> =>
    ((await api.get(`/api/chats/${made.json().id}`, owner)).json() as Json).turns.at(-1);
  // 이 공간의 서버 러너 하나 (일을 빌리지 않고 닿은 때만 바꾼다)
  const devices = ((await api.get('/api/devices', owner)).json() as Json).devices as Json[];
  const device = devices.find((d) => d.name === 'stuck-runner') as Json;
  await db.sql`
    INSERT INTO task.runners (space_id, device_id)
    SELECT space_id, ${device.id} FROM task.chats WHERE id = ${String(made.json().id)}`;
  await seen(5);
  const { taskId, status, noRunner } = await turn();
  assert.deepEqual([status, noRunner], ['queued', 'server']);

  const job = api.service(TurnBudgetJob);
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  await db.sql`UPDATE task.tasks SET created_at = now() - interval '20 minutes' WHERE id = ${taskId}`;
  await seen(20);
  await job.run(later(0));
  assert.equal((await turn()).status, 'queued', '서버가 막 켜졌으면 러너가 다시 붙기를 기다린다');
  await seen(-9);
  await job.run(later(11));
  assert.equal((await turn()).status, 'queued', '10분 안에 닿은 러너가 있으면 기다린다');
  await seen(20);
  await job.run(later(11));
  const ended = await turn();
  assert.equal(ended.status, 'failed');
  assert.match(ended.error, /맡을 러너가 없어요/);
  assert.equal(ended.noRunner, null);
  await db.sql`DELETE FROM task.runners WHERE device_id = ${device.id}`;
  for (const r of before)
    await db.sql`UPDATE task.runners SET last_seen_at = ${r.last_seen_at} WHERE id = ${r.id}`;
});
