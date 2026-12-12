import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, OutboxWorker } from '../../platform';

// 프로젝트로 열기 (2026-12-09). 대화는 프로젝트 없이 시작한다. 대표는 MCP project_offer로 "프로젝트로 열까요?" 카드를 내고
// 회차를 끝내며, 여는 것은 관리자의 POST api/chats/:id/project (대화 이름의 일반 프로젝트, 두 번 눌러도 하나).
// 보는 사람별: 방문자 · 주인 · 대표의 대화 회차 · 대표가 아닌 에이전트

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let worker: OutboxWorker;
let runner: string;
let member: Json;
const mark = randomUUID().slice(0, 8);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

const call = (token: string, name: string, args: Json = {}) =>
  api.mcp(token, 'tools/call', { name, arguments: args });

async function tool(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await call(token, name, args);
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as { isError?: boolean; structuredContent?: Json };
  assert.ok(!result.isError, JSON.stringify(result));
  return result.structuredContent ?? {};
}

async function refused(token: string, name: string, args: Json = {}): Promise<string> {
  const res = await call(token, name, args);
  const result = (res.json() as Json).result;
  assert.equal(result.isError, true, JSON.stringify(result));
  return JSON.stringify(result.content);
}

async function turnOf(chatId: string, turn: number): Promise<Json> {
  const jobs: Json[] = (await tool(runner, 'next_jobs', { limit: 5 })).jobs ?? [];
  const job = jobs.find(
    (j) => j.task.payload.chat?.chatId === chatId && j.task.payload.chat?.turn === turn,
  );
  assert.ok(job, `${turn}번째 회차가 빌려지지 않았다`);
  return job;
}

const detail = async (chatId: string) => ok(await api.get(`/api/chats/${chatId}`, owner));

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, {
    name: '프로젝트 열기',
    siteUrl: api.baseUrl,
    version,
  });
  runner = await api.connectDevice(owner, 'offer-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'offer-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  member = ok(
    await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name: `조사 ${mark}`,
      tool: 'claude',
      scopes: ['read_public'],
    }),
    201,
  );
});

after(async () => {
  await db.sql`UPDATE task.agents SET deleted_at = now() WHERE id = ${member.id}`;
  await api.close();
});

beforeEach(async () => {
  await drain();
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
});

describe('프로젝트로 열기', () => {
  test('새 대화는 프로젝트 없이 열린다. 대표가 제안하면 카드가 회차에 실리고 받을 것은 검사하지 않는다', async () => {
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '경쟁 서비스 세 곳 가격표 정리해줘',
      }),
      201,
    );
    assert.equal(chat.projectId, null, '대화는 프로젝트 없이 시작한다');
    const turn = await turnOf(chat.id, 1);
    await tool(turn.run_token, 'set_deliver', { deliver: 'file' });
    const lanes = [
      { kind: 'browser', note: '이 조사' },
      { kind: 'design', note: 'Penpot 시안' },
      { kind: 'code' },
    ];
    assert.match(
      await refused(turn.run_token, 'project_offer', { summary: '이어 만들기', lanes: [] }),
      /하나 이상/,
    );
    assert.match(
      await refused(turn.run_token, 'project_offer', {
        summary: '이어 만들기',
        lanes: [{ kind: 'code' }, { kind: 'code' }],
      }),
      /두 번/,
    );
    assert.match(
      await refused(turn.run_token, 'project_offer', {
        summary: '이어 만들기',
        lanes: [{ kind: 'audio' }],
      }),
      /browser/,
    );
    assert.deepEqual(
      await tool(turn.run_token, 'project_offer', { summary: '시안 · 코드까지 이어요', lanes }),
      { lanes: 3, next: 'finish_turn' },
    );
    assert.match(
      await refused(turn.run_token, 'project_offer', { summary: '또', lanes }),
      /이미 프로젝트를 제안했어요/,
    );
    await tool(runner, 'submit_result', {
      task_id: turn.task.id,
      request_id: randomUUID(),
      status: 'done',
      result: { text: '가격표를 정리했어요. 프로젝트로 열까요?' },
    });
    await drain();

    const room = await detail(chat.id);
    assert.equal(room.turns.length, 1, '받을 것(파일)이 없어도 다시 맡기지 않는다');
    assert.deepEqual(room.turns[0].projectOffer, {
      summary: '시안 · 코드까지 이어요',
      lanes: [
        { kind: 'browser', note: '이 조사' },
        { kind: 'design', note: 'Penpot 시안' },
        { kind: 'code', note: '' },
      ],
    });
    assert.ok(
      room.news.some((n: Json) => n.kind === 'question' && /프로젝트로 열지 물었어요/.test(n.text)),
      JSON.stringify(room.news),
    );

    // 관리자가 연다: 방문자는 막히고, 주인은 대화 이름의 일반 프로젝트 하나 (두 번 눌러도 하나)
    const open = (who: TestUser, version: number) =>
      api.request('POST', `/api/chats/${chat.id}/project`, who, { version });
    assert.ok([401, 403].includes((await open(TestUser.visitor, room.chat.version)).status));
    const opened = ok(await open(owner, room.chat.version));
    assert.ok(opened.projectId);
    const project = ok(await api.get(`/api/projects/${opened.projectId}`, owner));
    assert.deepEqual([project.kind, project.name], ['plain', '경쟁 서비스 세 곳 가격표 정리해줘']);
    assert.equal(
      ok(await open(owner, room.chat.version)).projectId,
      opened.projectId,
      '두 번 눌러도 하나',
    );

    // 프로젝트가 생긴 대화에는 다시 제안하지 못한다
    ok(
      await api.request('POST', `/api/chats/${chat.id}/messages`, owner, {
        requestId: randomUUID(),
        message: '열었어. 이어서 해줘',
        version: opened.version,
      }),
      201,
    );
    const next = await turnOf(chat.id, 2);
    assert.match(
      await refused(next.run_token, 'project_offer', { summary: '또', lanes }),
      /이미 프로젝트가 있는 대화/,
    );
  });

  test('대표가 아닌 에이전트는 제안하지 못한다', async () => {
    const task = ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId: member.id,
        title: '조사',
        instruction: '조사해 줘',
      }),
      201,
    );
    const jobs: Json[] = (await tool(runner, 'next_jobs', { limit: 5 })).jobs ?? [];
    const job = jobs.find((j) => j.task.id === task.id);
    assert.ok(job, '일이 빌려지지 않았다');
    assert.match(
      await refused(job.run_token, 'project_offer', {
        summary: '열어요',
        lanes: [{ kind: 'code' }],
      }),
      /대표만/,
    );
  });

  test('프로젝트로 열면 그 대화의 결과물이 프로젝트 폴더에 비친다 (F2)', async () => {
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: `로고 시안 ${mark}`,
      }),
      201,
    );
    const turn = await turnOf(chat.id, 1);
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64, 1)]);
    const ticket = await tool(runner, 'begin_upload', {
      task_id: turn.task.id,
      name: '로고.png',
      size: png.length,
      sha256: createHash('sha256').update(png).digest('hex'),
    });
    const put = await fetch(`${api.baseUrl}/api/outputs/upload`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        'x-moida-upload': String(ticket.token),
      },
      body: png,
    });
    assert.equal(put.status, 200, await put.text());
    await tool(runner, 'submit_result', {
      task_id: turn.task.id,
      request_id: randomUUID(),
      status: 'done',
      result: { text: '로고 시안을 만들었어요' },
    });
    await drain();
    const room = await detail(chat.id);
    const opened = ok(
      await api.request('POST', `/api/chats/${chat.id}/project`, owner, {
        version: room.chat.version,
      }),
    );
    await drain();
    await drain();
    const top = ok(await api.get(`/api/drive?projectId=${opened.projectId}`, owner));
    const design = top.folders.find((f: Json) => f.name === '디자인');
    const inside = ok(await api.get(`/api/drive?folderId=${design.id}`, owner));
    assert.deepEqual(
      inside.files.map((f: Json) => f.name),
      ['로고.png'],
    );
  });
});
