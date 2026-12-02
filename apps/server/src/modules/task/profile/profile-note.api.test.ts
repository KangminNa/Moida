import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, DomainEvent, OutboxWorker } from '../../platform';
import { ProfileTidyHandler } from './profile-tidy.handler';
import { ProfileTidy } from './profile-tidy.policy';

// 나에 대한 기록 (Moida 2 S4b, docs/운영.md 7장): 관리자는 콘솔에서 바로 쓰고 · 끝내고 · 지우고,
// AI는 propose_setting profile로 제안해 승인 뒤에만 바뀐다. 끝내지 않은 줄은 모든 에이전트의 일(next_jobs의 profile)에 실린다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writerDevice: Record<string, string>;
let runner: string;
let db: Database;
let worker: OutboxWorker;
let leadId: string;
let member: Json;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.status === 204 ? {} : res.json();
}

async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as Json;
  return result.isError
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') as Json }
    : { ok: true, body: (result.structuredContent ?? {}) as Json };
}

async function call(token: string, name: string, args: Json = {}): Promise<Json> {
  const { ok: done, body } = await tool(token, name, args);
  assert.equal(done, true, JSON.stringify(body));
  return body;
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

async function take(agentId: string): Promise<Json> {
  const made = ok(
    await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      agentId,
      instruction: '기록을 보며 일해 주세요',
    }),
    201,
  );
  for (let i = 0; i < 50; i++) {
    const { jobs } = (await call(runner, 'next_jobs', { limit: 5 })) as { jobs: Json[] };
    const mine = jobs.find((j) => j.task.id === made.id);
    if (mine) return mine;
    if (jobs.length === 0) break;
  }
  throw new Error('맡긴 일을 빌리지 못했어요');
}

/** 대표가 기록 바꾸기를 제안한다. approve면 관리자가 승인한다 */
async function propose(op: string, fields: Json, target?: Json, approve = true) {
  const job = await take(leadId);
  const asked = await tool(String(job.run_token), 'propose_setting', {
    request_id: randomUUID(),
    setting: 'profile',
    op,
    ...(target ? { target_id: target.id, version: target.version } : {}),
    fields,
    note: '대화에서 관리자가 한 말',
  });
  if (!asked.ok || !approve) return asked;
  const approval = ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner));
  ok(
    await api.request('POST', `/api/approvals/${approval.id}/decide`, owner, {
      version: approval.version,
      decision: 'approve',
    }),
  );
  await drain();
  return asked;
}

const created = (res: ApiResult): Json => ok(res, 201);
const notes = async (): Promise<Json> => ok(await api.get('/api/profile', owner));
const add = (block: string, body: string, requestId = randomUUID()) =>
  api.request('POST', '/api/profile/notes', owner, { requestId, block, body });

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const space = ok(await api.get('/api/space'));
  ok(
    await api.request('PUT', '/api/space', owner, {
      name: space.name || '나에 대한 기록',
      siteUrl: api.baseUrl,
      version: space.version,
    }),
  );
  writerDevice = { authorization: `Bearer ${await api.writeDevice(owner, 'profile-writer')}` };
  runner = await api.connectDevice(owner, 'profile-runner');
  const { devices } = ok(await api.get('/api/devices', owner));
  const device = (devices as Json[]).find((d) => d.name === 'profile-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message: '안녕' }),
    201,
  );
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  leadId = String(ok(await api.get('/api/agents/lead', owner)).lead.id);
  member = ok(
    await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name: `기록 에이전트 ${randomUUID().slice(0, 6)}`,
      tool: 'claude',
    }),
    201,
  );
});

after(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  await db.sql`UPDATE task.agents SET status = 'paused' WHERE id = ${String(member.id)}`;
  await drain();
  await api.close();
});

describe('나에 대한 기록', () => {
  test('관리자만: 방문자 · write 기기는 막힌다', async () => {
    assert.ok([401, 403].includes((await api.get('/api/profile', TestUser.visitor)).status));
    const device = await api.request(
      'GET',
      '/api/profile',
      TestUser.visitor,
      undefined,
      writerDevice,
    );
    assert.equal(device.status, 403);
  });

  test('관리자가 쓴 줄은 확정이고 모든 에이전트의 일에 실린다. 같은 requestId는 한 줄', async () => {
    const requestId = randomUUID();
    const first = created(await add('me', '결론부터   짧게 듣고 싶다', requestId));
    const again = created(await add('me', '결론부터 짧게 듣고 싶다', requestId));
    assert.equal(again.id, first.id);
    assert.deepEqual(
      [first.body, first.certainty, first.writtenBy, first.endedAt],
      ['결론부터 짧게 듣고 싶다', 'stated', 'owner', null],
    );
    created(await add('work', '비유를 쓰지 않는다'));
    const job = await take(String(member.id));
    const lines = job.profile as Json[];
    assert.ok(lines.some((l) => l.block === 'me' && l.body === '결론부터 짧게 듣고 싶다'));
    assert.ok(lines.some((l) => l.block === 'work' && l.certainty === 'stated'));
    const lead = await take(leadId);
    assert.ok((lead.profile as Json[]).length >= 2, '대표의 일에도');
  });

  test('모르는 블록 · 블록 상한(2000자)을 넘는 줄은 422', async () => {
    assert.equal((await add('hobby', '모르는 블록')).status, 422);
    const long = 'ㄱ'.repeat(290);
    for (let i = 0; i < 6; i++) created(await add('company', `${i}${long}`));
    const over = await add('company', `넘침${long}`);
    assert.equal(over.status, 422, over.text);
    assert.match(over.text, /2000자/);
  });

  test('AI의 제안은 승인 뒤에만 들어가고 추정이 기본이다. 관리자가 쓴 줄은 AI가 끝내지 못한다', async () => {
    const before = (await notes()).notes.length;
    const pending = await propose(
      'create',
      { block: 'me', body: '아침에 일한다', source: 'chat:1' },
      undefined,
      false,
    );
    assert.equal(pending.ok, true, JSON.stringify(pending.body));
    assert.equal((await notes()).notes.length, before, '승인 전에는 없다');

    await propose('create', { block: 'me', body: '저녁보다 아침에 일한다', source: 'chat:2' });
    const made = ((await notes()).notes as Json[]).find((n) => n.body === '저녁보다 아침에 일한다');
    assert.ok(made);
    assert.deepEqual([made.certainty, made.writtenBy, made.fromApproval], ['inferred', 'ai', true]);

    const mine = ((await notes()).notes as Json[]).find((n) => n.writtenBy === 'owner') as Json;
    const refused = await propose('edit', { end: true }, mine, false);
    assert.equal(refused.ok, false);
    assert.match(String(refused.body.message), /관리자가 쓴 기록/);

    // 사실이 바뀌면 새 줄 + 옛 줄 끝내기 (옛 줄은 끝낸 줄로 남는다)
    await propose('create', {
      block: 'me',
      body: '요즘은 밤에 일한다',
      certainty: 'stated',
      ends: [made.id],
    });
    const after = await notes();
    assert.ok(
      (after.notes as Json[]).some(
        (n) => n.body === '요즘은 밤에 일한다' && n.certainty === 'stated',
      ),
    );
    const ended = (after.ended as Json[]).find((n) => n.id === made.id) as Json;
    assert.deepEqual([typeof ended.endedAt, ended.endedBy], ['string', 'ai']);
  });

  test('관리자는 끝내고 완전히 지운다. 끝낸 줄은 일에 실리지 않는다', async () => {
    const note = created(await add('work', `끝낼 줄 ${randomUUID().slice(0, 6)}`));
    const ended = ok(
      await api.request('POST', `/api/profile/notes/${note.id}/end`, owner, {
        version: note.version,
      }),
    );
    assert.equal(ended.endedBy, 'owner');
    const job = await take(String(member.id));
    assert.equal(
      (job.profile as Json[]).some((l) => l.body === note.body),
      false,
    );
    const stale = await api.request('DELETE', `/api/profile/notes/${note.id}`, owner, {
      version: note.version,
    });
    assert.equal(stale.status, 409, '본 버전이 낡았으면');
    ok(
      await api.request('DELETE', `/api/profile/notes/${note.id}`, owner, {
        version: ended.version,
      }),
      204,
    );
    const left = await notes();
    assert.equal(
      [...left.notes, ...left.ended].some((n: Json) => n.id === note.id),
      false,
    );
  });
});

describe('하루 한 번 기록 정리 (기록 에이전트)', () => {
  test('관리자의 메시지가 MIN_MESSAGES개 쌓이면 기록 에이전트에게 정리 일 하나 (두 번 와도 하나)', async () => {
    const [lead] = await db.sql<{ space_id: string }[]>`
      SELECT space_id FROM task.agents WHERE id = ${leadId}`;
    const spaceId = String(lead?.space_id);
    // 앞 시험이 만든 대화 회차는 지난 정리 뒤로 셈에 들어가지 않게 한다: 정리 일 하나를 끝낸 것으로 둔다
    await db.sql`
      UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
      WHERE status IN ('queued', 'running', 'waiting')`;
    // 다른 시험의 대화로 오늘 정리 일이 이미 생겼을 수 있다 (전체 실행): 그 줄은 정리 일의 요청에서 뺀다
    await db.sql`
      UPDATE task.tasks SET request_id = 'old-' || request_id
      WHERE space_id = ${spaceId} AND request_id LIKE ${`${ProfileTidy.PREFIX}%`}`;
    const handler = api.service(ProfileTidyHandler);
    const done = new DomainEvent('task.task.changed', 1, spaceId, {
      taskId: randomUUID(),
      status: 'done',
      title: '일',
    });
    const tidies = () =>
      db.sql<{ agent_id: string; instruction: string; priority: number }[]>`
        SELECT agent_id, instruction, priority FROM task.tasks
        WHERE space_id = ${spaceId} AND request_id LIKE ${`${ProfileTidy.PREFIX}%`}`;
    const before = (await tidies()).length;
    const [memory] = await db.sql<{ id: string }[]>`
      SELECT id FROM task.agents WHERE space_id = ${spaceId} AND preset = 'memory' AND deleted_at IS NULL`;
    assert.ok(memory, '기록 에이전트가 있다');
    for (let i = 0; i < ProfileTidy.MIN_MESSAGES; i++)
      ok(
        await api.request('POST', '/api/chats', owner, {
          requestId: randomUUID(),
          message: `앞으로 보고는 결론부터 짧게 해줘 ${i}`,
        }),
        201,
      );
    await handler.handle(done);
    await handler.handle(done);
    const made = await tidies();
    assert.equal(made.length, before + 1, '공간 · 날마다 하나');
    const tidy = made.at(-1);
    assert.equal(tidy?.agent_id, memory?.id);
    assert.equal(tidy?.priority, ProfileTidy.PRIORITY);
    assert.match(String(tidy?.instruction), /# 나에 대한 기록 정리/);
    assert.match(String(tidy?.instruction), /결론부터 짧게 해줘 4/);
  });
});
