import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, DomainEvent, OutboxWorker } from '../../platform';
import { SkillReviewHandler } from './skill-review.handler';
import { SkillReviews } from './skill-review.policy';

// 역할마다 스킬을 키운다 (2026-11-28): 에이전트 화면의 역할별 스킬 · 성장 기록(GET api/skill-roles/:role)과
// 역할의 성장 점검 (역할 에이전트가 끝낸 일이 EVERY_DONE개 쌓이면 그 역할 에이전트에게 "스킬 점검" 일 하나)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writerDevice: Record<string, string>;
let db: Database;
let worker: OutboxWorker;
let spaceId: string;
let writer: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

/** 작가에게 일을 맡기고 끝낸 것으로 둔다 (러너 없이: 점검은 끝낸 일의 수만 본다) */
async function doneTask(): Promise<string> {
  const made = ok(
    await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      agentId: writer,
      instruction: '짧은 소개 글을 써 주세요',
    }),
    201,
  );
  await db.sql`
    UPDATE task.tasks SET status = 'done', finished_at = now(), lease_until = NULL
    WHERE id = ${String(made.id)}`;
  return String(made.id);
}

const reviews = () => db.sql<
  { id: string; agent_id: string; instruction: string; priority: number }[]
>`
  SELECT id, agent_id, instruction, priority FROM task.tasks
  WHERE request_id LIKE ${`${SkillReviews.PREFIX}%`} AND request_id NOT LIKE '%:base-%'
  ORDER BY created_at`;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  writerDevice = { authorization: `Bearer ${await api.writeDevice(owner, 'skill-role-writer')}` };
  // 대화를 열면 대표와 역할 에이전트가 생긴다 (AgentRoster)
  ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message: '안녕' }),
    201,
  );
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  const [row] = await db.sql<{ id: string; space_id: string }[]>`
    SELECT id, space_id FROM task.agents WHERE preset = 'writer' AND deleted_at IS NULL LIMIT 1`;
  writer = String(row?.id);
  spaceId = String(row?.space_id);
  // 같은 DB의 앞 시험 파일들도 역할 에이전트의 일을 끝내 점검 일을 만들었을 수 있다 (스킬 시험 일 등):
  // 옛 점검 일은 이름을 바꿔 빼고, 지금을 기준으로 삼는 끝난 점검 일 하나를 둔다 (끝낸 일은 그 뒤로만 센다)
  await db.sql`UPDATE task.tasks SET request_id = 'old-' || request_id WHERE request_id LIKE ${`${SkillReviews.PREFIX}%`}`;
  const base = ok(
    await api.request('POST', '/api/tasks', owner, {
      requestId: `${SkillReviews.PREFIX}${spaceId}:writer:base-${randomUUID()}`,
      agentId: writer,
      title: '기준',
      instruction: '기준',
    }),
    201,
  );
  await db.sql`UPDATE task.tasks SET status = 'done', finished_at = now() WHERE id = ${String(base.id)}`;
});

after(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  await drain();
  await api.close();
});

describe('역할별 스킬 · 성장 점검', () => {
  test('역할의 스킬은 관리자만: 그 역할을 키우는 스킬과 모든 역할 스킬, 모르는 역할은 빈 목록', async () => {
    assert.ok(
      [401, 403].includes((await api.get('/api/skill-roles/writer', TestUser.visitor)).status),
    );
    const device = await api.request(
      'GET',
      '/api/skill-roles/writer',
      TestUser.visitor,
      undefined,
      writerDevice,
    );
    assert.equal(device.status, 403);
    const role = ok(await api.get('/api/skill-roles/writer', owner));
    const names = (role.skills as Json[]).map((s) => s.name);
    assert.equal(role.roleName, '글쓰기 에이전트');
    assert.ok(names.includes('moida-newsletter'), '작가의 스킬 (moida-roles: writer)');
    assert.ok(names.includes('moida-work'), 'moida-roles가 없으면 모든 역할');
    assert.equal(names.includes('moida-code'), false, '다른 역할의 스킬은 빼고');
    assert.equal(names.includes('moida-runner'), false, '지시문 틀은 스킬 목록이 아니다');
    const none = ok(await api.get('/api/skill-roles/nobody', owner));
    assert.deepEqual([none.roleName, none.skills], [null, []]);
  });

  test('역할 에이전트가 일을 EVERY_DONE개 끝내면 그 에이전트에게 스킬 점검 일 하나 (두 번 와도 하나)', async () => {
    const handler = api.service(SkillReviewHandler);
    const event = (taskId: string) =>
      new DomainEvent('task.task.changed', 1, spaceId, { taskId, status: 'done', title: '글' });
    let last = '';
    for (let i = 0; i < SkillReviews.EVERY_DONE - 1; i++) last = await doneTask();
    await handler.handle(event(last));
    assert.equal((await reviews()).length, 0, '아직 모자라다');
    last = await doneTask();
    await handler.handle(event(last));
    await handler.handle(event(last));
    const made = await reviews();
    assert.equal(made.length, 1, '공간 · 역할 · 날마다 하나');
    assert.equal(made[0]?.agent_id, writer);
    assert.equal(made[0]?.priority, SkillReviews.PRIORITY);
    assert.match(String(made[0]?.instruction), /^# 스킬 점검: 글쓰기 에이전트/);
    assert.match(String(made[0]?.instruction), /moida-newsletter/);
    // 점검 일이 열려 있으면 더 만들지 않고, 점검 일 자체가 끝난 것은 세지 않는다
    await handler.handle(event(await doneTask()));
    assert.equal((await reviews()).length, 1);
  });
});
