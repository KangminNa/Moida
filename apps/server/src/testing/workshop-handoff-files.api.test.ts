import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Database, OutboxWorker } from '../modules/platform';
import { ApiClient, type ApiResult, TestUser } from './api-client';

// 넘겨받은 파일을 코드 칸에 내려 두기 (K3b-1, docs/작업장.md 18.6): 일의 room.received[].files로 무엇이 있는지 보고,
// 작업 토큰의 MCP room_download_begin으로 표를 받아 GET api/room-versions/download에서 받는다.
// 받은 버전이 아니거나 없는 파일은 404, 표가 없거나 틀리면 403. 코드 일은 일감의 시안을 begin_download로 받는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let runner: string;
let worker: OutboxWorker;
const HASH = 'd'.repeat(64);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

/** MCP 도구 한 번. 실패면 { error: 글 } */
async function call(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as {
    isError?: boolean;
    structuredContent?: Json;
    content?: { text: string }[];
  };
  if (result.isError) return { error: result.content?.map((c) => c.text).join(' ') ?? '' };
  return result.structuredContent ?? {};
}
async function tool(token: string, name: string, args: Json = {}): Promise<Json> {
  const answer = await call(token, name, args);
  assert.equal(answer.error, undefined, JSON.stringify(answer));
  return answer;
}

async function project(): Promise<Json> {
  const body = { requestId: randomUUID(), kind: 'plain', name: `받기 ${randomUUID().slice(0, 6)}` };
  return ok(await api.request('POST', '/api/projects', owner, body), 201);
}
async function room(projectId: string, name: string): Promise<Json> {
  const body = { requestId: randomUUID(), kind: 'design', name, projectId };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}
/** 작업에 글 하나 → 첫 버전 id */
async function post(roomId: string, body: string): Promise<string> {
  const item = ok(
    await api.request('POST', `/api/rooms/${roomId}/posts`, owner, {
      requestId: randomUUID(),
      title: '조사',
      body,
    }),
    201,
  );
  return String(item.versions[0].id);
}

/** 그 대화의 회차를 빌린다 */
async function turnOf(chatId: string): Promise<Json> {
  for (let i = 0; i < 5; i++) {
    const { jobs } = await tool(runner, 'next_jobs', { limit: 5 });
    const job = (jobs as Json[]).find((j) => j.task.payload.chat?.chatId === chatId);
    if (job) return job;
    await drain();
  }
  throw new Error('일을 빌리지 못했다');
}
async function chat(more: Json = {}): Promise<Json> {
  const body = { requestId: randomUUID(), message: '받은 것을 보고 이어서 해 줘', ...more };
  const opened = ok(await api.request('POST', '/api/chats', owner, body), 201);
  return turnOf(String(opened.id));
}

const fetchFile = (header: string, token: string | null) =>
  fetch(`${api.baseUrl}/api/room-versions/download`, {
    headers: token === null ? {} : { [header]: token },
  });

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, {
    name: '받기',
    siteUrl: api.baseUrl,
    version,
  });
  runner = await api.connectDevice(owner, 'handoff-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'handoff-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
});
after(async () => {
  await db.sql`DELETE FROM task.outputs WHERE blob_hash = ${HASH}`;
  await api.close();
});
beforeEach(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
});

describe('넘겨받은 파일 받기 (K3b-1)', () => {
  test('받은 버전의 파일만 표를 받고, 받은 글은 원본 그대로다', async () => {
    const p = await project();
    const from = await room(p.id, '조사');
    const to = await room(p.id, '받는 쪽');
    const body = '# 조사한 것\n\n- 경쟁 화면 셋';
    const v = await post(from.id, body);
    const kept = await post(from.id, '넘기지 않은 글');
    ok(
      await api.request('POST', `/api/rooms/${from.id}/handoffs`, owner, {
        requestId: randomUUID(),
        itemVersionId: v,
        toRoomId: to.id,
      }),
      201,
    );

    const job = await chat({ roomId: to.id });
    const got = (job.room.received as Json[])[0] as Json;
    assert.equal(got.version.id, v);
    assert.deepEqual(got.files, [
      {
        part: 'body',
        name: 'README.md',
        mime: 'text/markdown',
        bytes: Buffer.byteLength(body),
      },
    ]);
    const seen = await tool(job.run_token, 'room');
    assert.deepEqual(seen.received[0].files, got.files);

    const ticket = await tool(job.run_token, 'room_download_begin', {
      version_id: v,
      part: 'body',
    });
    assert.deepEqual(
      [ticket.download_path, ticket.header, ticket.name, ticket.part],
      ['/api/room-versions/download', 'x-moida-download-room', 'README.md', 'body'],
    );
    const res = await fetchFile(ticket.header, ticket.token);
    assert.equal(res.status, 200);
    assert.match(String(res.headers.get('content-security-policy')), /^sandbox/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(sha(Buffer.from(await res.arrayBuffer())), sha(body));

    // 받지 않은 버전 · 없는 파일 · 모르는 이름
    for (const args of [
      { version_id: kept, part: 'body' },
      { version_id: v, part: 'main' },
      { version_id: randomUUID(), part: 'body' },
    ]) {
      const miss = await call(job.run_token, 'room_download_begin', args);
      assert.match(String(miss.error), /받은 버전의 파일이 아니에요/, JSON.stringify(args));
    }
    const wrong = await call(job.run_token, 'room_download_begin', { version_id: v, part: 'x' });
    assert.ok(wrong.error, '모르는 part는 받지 않는다');

    // 표가 없거나 틀리면 403
    assert.equal((await fetchFile(ticket.header, null)).status, 403);
    assert.equal((await fetchFile(ticket.header, `${ticket.token}x`)).status, 403);
    assert.equal((await api.get('/api/room-versions/download', TestUser.visitor)).status, 403);
  });

  test('다른 작업의 일은 그 넘김을 받지 못한다', async () => {
    const p = await project();
    const from = await room(p.id, '조사');
    const to = await room(p.id, '받는 쪽');
    const other = await room(p.id, '옆 작업');
    const v = await post(from.id, '넘긴 글');
    ok(
      await api.request('POST', `/api/rooms/${from.id}/handoffs`, owner, {
        requestId: randomUUID(),
        itemVersionId: v,
        toRoomId: to.id,
      }),
      201,
    );
    const job = await chat({ roomId: other.id });
    assert.deepEqual(job.room.received, []);
    const miss = await call(job.run_token, 'room_download_begin', { version_id: v, part: 'body' });
    assert.match(String(miss.error), /받은 버전의 파일이 아니에요/);
  });
});

describe('코드 일의 일감 시안 (K3b-1)', () => {
  test('일감이 고른 시안과 그 그림은 begin_download로, 다른 결과물은 받지 못한다', async () => {
    const p = await project();
    const item = ok(
      await api.request('POST', `/api/projects/${p.id}/work-items`, owner, {
        requestId: randomUUID(),
        title: '첫 화면',
        kind: 'feature',
      }),
      201,
    );
    const job = await chat();
    const taskId = String(job.task.id);
    const made = async (name: string, shot: boolean) => {
      const [row] = await db.sql<{ id: string }[]>`
        INSERT INTO task.outputs (space_id, task_id, run_id, name, kind, mime, size_bytes, blob_hash, shot)
        SELECT space_id, task_id, id, ${name}, 'document', 'text/html', 10, ${HASH}, ${shot}
          FROM task.task_runs WHERE task_id = ${taskId} ORDER BY id DESC LIMIT 1
        RETURNING id`;
      return String(row?.id);
    };
    const draft = await made('시안.html', false);
    const desktop = await made('시안-데스크톱.png', true);
    const stranger = await made('다른 것.html', false);
    await db.sql`UPDATE task.work_items SET design_output_id = ${draft} WHERE id = ${item.id}`;
    await db.sql`
      UPDATE task.tasks SET kind = 'code',
        payload = payload || jsonb_build_object('work_item_id', ${String(item.id)}::text)
      WHERE id = ${taskId}`;

    for (const id of [draft, desktop]) {
      const ticket = await tool(runner, 'begin_download', { task_id: taskId, output_id: id });
      assert.equal(ticket.header, 'x-moida-download');
    }
    const refused = await call(runner, 'begin_download', { task_id: taskId, output_id: stranger });
    assert.match(String(refused.error), /일감의 시안도 아니에요/);
  });
});
