import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, OutboxWorker } from '../../platform';

// 시안 고르기 (docs/운영.md 13.4, P4). 대표가 MCP offer_drafts로 디자이너 에이전트의 동작하는 HTML 시안 2~3벌을
// 대화의 카드로 내고 회차를 끝낸다. 카드는 시안마다 러너가 찍은 폰 · 데스크톱 그림(같은 작업의 shot 결과물)을 싣는다.
// 관리자가 고르면 일감이 있으면 POST api/work-items/:id/design (디자인 단계였으면 다음 단계), 고른 것은 다음 회차의 메시지.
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

/** 그 일의 마지막 실행에 결과물 하나 (러너가 올린 것처럼). shot이면 찍은 그림 */
async function output(job: Json, name: string, shot = false): Promise<string> {
  const [run] =
    await db.sql`SELECT id, space_id FROM task.task_runs WHERE task_id = ${job.task.id} ORDER BY id DESC LIMIT 1`;
  const [row] = await db.sql`
    INSERT INTO task.outputs (space_id, task_id, run_id, name, kind, mime, size_bytes, blob_hash, shot)
    VALUES (${run?.space_id}, ${job.task.id}, ${run?.id}, ${name}, 'document',
            ${shot ? 'image/png' : 'text/html'}, 10, ${'e'.repeat(64)}, ${shot})
    RETURNING id`;
  return String(row?.id);
}

/** 디자인 작업에 그림 한 장 (room_design_keep이 남기는 그림 버전과 같은 모양: 파일 결과물의 첫 버전) */
async function roomImage(
  roomId: string,
  name: string,
): Promise<{ versionId: string; itemId: string }> {
  const res = await fetch(
    `${api.baseUrl}/api/rooms/${roomId}/files?${new URLSearchParams({ name })}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', cookie: owner.header },
      body: Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from(name),
      ]),
    },
  );
  const json = (await res.json()) as Json;
  assert.equal(res.status, 201, JSON.stringify(json));
  return { versionId: json.versions[0].id, itemId: json.id };
}

const detail = async (chatId: string) => ok(await api.get(`/api/chats/${chatId}`, owner));

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '시안', siteUrl: api.baseUrl, version });
  runner = await api.connectDevice(owner, 'drafts-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'drafts-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  member = ok(
    await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name: `디자인 ${mark}`,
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

describe('시안 고르기', () => {
  test('대표가 시안 2~3벌을 카드로 내면 회차에 실리고 소식이 남는다. 받을 것은 검사하지 않는다', async () => {
    const project = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        name: '시안 프로젝트',
        slug: `drafts-${mark}`,
        repoId: randomUUID(),
      }),
      201,
    );
    const item = ok(
      await api.request('POST', `/api/projects/${project.id}/work-items`, owner, {
        requestId: randomUUID(),
        title: '첫 화면',
        kind: 'feature',
      }),
      201,
    );
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '첫 화면 시안 몇 개 보여 줘',
      }),
      201,
    );
    const turn = await turnOf(chat.id, 1);
    await tool(turn.run_token, 'set_deliver', { deliver: 'file' });
    const one = await output(turn, 'draft-1.html');
    const two = await output(turn, 'draft-2.html');
    const desktop = await output(turn, 'draft-1-데스크톱.png', true);
    const phone = await output(turn, 'draft-1-폰.png', true);
    const notes = await output(turn, 'notes.md');
    const drafts = [
      { output_id: one, title: '카드형', note: '목록을 카드로' },
      { output_id: two, title: '표형' },
    ];

    assert.match(
      await refused(turn.run_token, 'offer_drafts', {
        summary: '첫 화면',
        drafts: [drafts[0]],
      }),
      /2~3벌/,
    );
    assert.match(
      await refused(turn.run_token, 'offer_drafts', {
        summary: '첫 화면',
        drafts: [drafts[0], { output_id: notes, title: '메모' }],
      }),
      /HTML 결과물/,
    );
    assert.match(
      await refused(turn.run_token, 'offer_drafts', {
        summary: '첫 화면',
        drafts: [drafts[0], { output_id: randomUUID(), title: '없음' }],
      }),
      /없거나 휴지통/,
    );
    assert.deepEqual(
      await tool(turn.run_token, 'offer_drafts', {
        summary: '첫 화면 두 갈래',
        work_item_id: item.id,
        drafts,
      }),
      { offered: 2, without_shots: 1, next: 'finish_turn' },
    );
    assert.match(
      await refused(turn.run_token, 'offer_drafts', { summary: '또', drafts }),
      /이미 시안을 냈어요/,
    );
    await tool(runner, 'submit_result', {
      task_id: turn.task.id,
      request_id: randomUUID(),
      status: 'done',
      result: { text: '시안 두 벌 중 골라 주세요' },
    });
    await drain();

    const room = await detail(chat.id);
    assert.equal(room.turns.length, 1, '받을 것(파일)이 없어도 다시 맡기지 않는다');
    assert.deepEqual(room.turns[0].drafts, {
      summary: '첫 화면 두 갈래',
      workItemId: item.id,
      drafts: [
        {
          outputId: one,
          roomVersionId: null,
          itemId: null,
          roomId: null,
          name: 'draft-1.html',
          title: '카드형',
          note: '목록을 카드로',
          desktop,
          phone,
        },
        {
          outputId: two,
          roomVersionId: null,
          itemId: null,
          roomId: null,
          name: 'draft-2.html',
          title: '표형',
          note: '',
          desktop: null,
          phone: null,
        },
      ],
    });
    assert.ok(
      room.news.some((n: Json) => n.kind === 'question' && /시안 2벌을 냈어요/.test(n.text)),
      JSON.stringify(room.news),
    );

    // 관리자가 고른다: 방문자는 403, 주인은 디자인 단계에서 다음 단계(설계)로
    let current = ok(
      await api.request('PATCH', `/api/work-items/${item.id}`, owner, {
        version: item.version,
        stage: 'design',
      }),
    );
    assert.equal(
      (
        await api.request('POST', `/api/work-items/${item.id}/design`, TestUser.visitor, {
          version: current.version,
          outputId: one,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await api.request('POST', `/api/work-items/${item.id}/design`, owner, {
          version: current.version,
          outputId: notes,
        })
      ).status,
      422,
    );
    current = ok(
      await api.request('POST', `/api/work-items/${item.id}/design`, owner, {
        version: current.version,
        outputId: one,
      }),
      201,
    );
    assert.deepEqual([current.designOutputId, current.stage], [one, 'architect']);
    // 디자인 단계가 아니면 고른 시안만 적고 단계는 그대로
    current = ok(
      await api.request('POST', `/api/work-items/${item.id}/design`, owner, {
        version: current.version,
        outputId: two,
      }),
      201,
    );
    assert.deepEqual([current.designOutputId, current.stage], [two, 'architect']);
  });

  test('대표가 아닌 에이전트는 시안을 내지 못한다', async () => {
    ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId: member.id,
        title: '그냥 일',
        instruction: '쓰기',
      }),
      201,
    );
    const jobs: Json[] = (await tool(runner, 'next_jobs', { limit: 5 })).jobs ?? [];
    const plain = jobs.find((j) => j.task.title === '그냥 일') as Json;
    const a = await output(plain, 'draft-1.html');
    const b = await output(plain, 'draft-2.html');
    assert.match(
      await refused(plain.run_token, 'offer_drafts', {
        summary: '시안',
        drafts: [
          { output_id: a, title: '하나' },
          { output_id: b, title: '둘' },
        ],
      }),
      /대표만/,
    );
  });
  test('Penpot 시안 (G3): 작업의 그림 버전을 room_version_id로 내고, 없는 버전 · 일감과 함께 · 둘 다는 거절', async () => {
    const room = ok(
      await api.request('POST', '/api/rooms', owner, {
        requestId: randomUUID(),
        kind: 'design',
        name: `Penpot 시안 ${mark}`,
      }),
      201,
    );
    const a = await roomImage(room.id, '시안 · 차분.png');
    const b = await roomImage(room.id, '시안 · 굵게.png');
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: 'Penpot으로 시안 잡아 줘',
      }),
      201,
    );
    const turn = await turnOf(chat.id, 1);
    const html = await output(turn, 'draft-1.html');
    const drafts = [
      { room_version_id: a.versionId, title: '차분', note: '여백 넓게' },
      { room_version_id: b.versionId, title: '굵게' },
    ];
    assert.match(
      await refused(turn.run_token, 'offer_drafts', {
        summary: '첫 화면',
        drafts: [drafts[0], { room_version_id: randomUUID(), title: '없음' }],
      }),
      /그림이 아닌 작업의 버전/,
    );
    assert.match(
      await refused(turn.run_token, 'offer_drafts', {
        summary: '첫 화면',
        drafts: [drafts[0], { output_id: html, room_version_id: b.versionId, title: '둘 다' }],
      }),
      /하나만/,
    );
    assert.match(
      await refused(turn.run_token, 'offer_drafts', {
        summary: '첫 화면',
        work_item_id: randomUUID(),
        drafts,
      }),
      /work_item_id|일감/,
    );
    assert.deepEqual(
      await tool(turn.run_token, 'offer_drafts', { summary: 'Penpot 두 갈래', drafts }),
      { offered: 2, without_shots: 0, next: 'finish_turn' },
    );
    await tool(runner, 'submit_result', {
      task_id: turn.task.id,
      request_id: randomUUID(),
      status: 'done',
      result: { text: '골라 주세요' },
    });
    await drain();
    const offered = (await detail(chat.id)).turns[0].drafts;
    assert.deepEqual(
      offered.drafts.map((d: Json) => [
        d.outputId,
        d.roomVersionId,
        d.itemId,
        d.roomId,
        d.name,
        d.title,
      ]),
      [
        [null, a.versionId, a.itemId, room.id, '시안 · 차분.png', '차분'],
        [null, b.versionId, b.itemId, room.id, '시안 · 굵게.png', '굵게'],
      ],
    );
  });
});
