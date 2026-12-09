import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Database, OutboxWorker } from '../modules/platform';
import { ApiClient, type ApiResult, type TestUser } from './api-client';
import { DesignPlan } from './design-plan';
import { pauseGateReviewer } from './gate-reviewer';

// 에이전트의 작업 도구 (docs/작업장.md 12.6, W1b-3): 대화를 열 때 고른 작업(chats.room_id)을 회차 · 하위 작업이 물려받고,
// 작업 토큰은 그 작업에서만 room · room_put · room_comment를 쓴다. 작업이 없는 일은 no_room, 보관한 작업의 쓰기는 room_archived.
// 파일은 이 일이나 그 아래 일이 낸 결과물만 (다른 일의 것은 404)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let runner: string;
let worker: OutboxWorker;
let restoreReviewer: (() => Promise<void>) | undefined;
const HASH = 'e'.repeat(64);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

/** MCP 도구 한 번. 실패면 { error: 글 } */
async function call(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', {
    name,
    arguments: await DesignPlan.before(api, token, name, args),
  });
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

async function room(kind = 'design'): Promise<Json> {
  const body = { requestId: randomUUID(), kind, name: `도구 ${randomUUID().slice(0, 6)}` };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}
const open = async (message: string, more: Json = {}) =>
  ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message, ...more }),
    201,
  );

/** 그 작업의 일을 빌린다 */
async function jobOf(taskId: (j: Json) => boolean): Promise<Json> {
  for (let i = 0; i < 5; i++) {
    const { jobs } = await tool(runner, 'next_jobs', { limit: 5 });
    const job = (jobs as Json[]).find(taskId);
    if (job) return job;
    await drain();
  }
  throw new Error('일을 빌리지 못했다');
}
const turnOf = (chatId: string) => jobOf((j) => j.task.payload.chat?.chatId === chatId);

/** 그 일의 마지막 실행이 낸 결과물 (러너의 올리기 대신 줄만) */
async function made(taskId: string, name: string): Promise<string> {
  const [row] = await db.sql<{ id: string }[]>`
    INSERT INTO task.outputs (space_id, task_id, run_id, name, kind, mime, size_bytes, blob_hash)
    SELECT space_id, task_id, id, ${name}, 'document', 'text/html', 10, ${HASH}
      FROM task.task_runs WHERE task_id = ${taskId} ORDER BY id DESC LIMIT 1
    RETURNING id`;
  return String(row?.id);
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  restoreReviewer = await pauseGateReviewer(api, owner);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, {
    name: '작업 도구',
    siteUrl: api.baseUrl,
    version,
  });
  runner = await api.connectDevice(owner, 'room-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'room-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
});
after(async () => {
  await restoreReviewer?.();
  await db.sql`DELETE FROM task.outputs WHERE blob_hash = ${HASH}`;
  await api.close();
});
beforeEach(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
});

describe('에이전트의 작업 도구 (W1b-3)', () => {
  test('대화가 고른 작업에 글을 쓰고 새 판 · 댓글을 더한다. 주인의 판에 에이전트로 보인다', async () => {
    const r = await room();
    const chat = await open('작업에 글 하나 써 줘', { roomId: r.id });
    assert.equal(chat.roomId, r.id);
    assert.equal(ok(await api.get(`/api/chats/${chat.id}`, owner)).chat.roomId, r.id);
    const job = await turnOf(chat.id);

    const seen = await tool(job.run_token, 'room');
    assert.equal(seen.room.id, r.id);
    assert.equal(seen.room.kind, 'design');
    assert.deepEqual(seen.items, []);

    const once = randomUUID();
    const { item: first, suggestion: none } = await tool(job.run_token, 'room_put', {
      request_id: once,
      title: '첫 글',
      body: '# 안녕',
    });
    assert.equal(first.kind, 'post');
    assert.equal(none, null, '새 글은 제안이 아니라 v1');
    const again = await tool(job.run_token, 'room_put', {
      request_id: once,
      title: '첫 글',
      body: '# 안녕',
    });
    assert.equal(again.item.id, first.id, '같은 request_id는 처음 결과물');

    // 이미 있는 글에는 판이 아니라 제안 (W3e-1): 판은 그대로, 사람이 문단마다 골라 받는다
    const second = await tool(job.run_token, 'room_put', {
      item_id: first.id,
      body: '# 안녕하세요',
      note: '인사를 고침',
    });
    assert.deepEqual(
      second.item.versions.map((v: Json) => v.n),
      [1],
    );
    assert.equal(second.suggestion.baseN, 1);
    assert.equal(second.suggestion.byKind, 'agent');
    assert.equal(second.suggestion.body, '# 안녕하세요');
    const one = await tool(job.run_token, 'room', { item_id: first.id });
    assert.equal(one.versions[0].body, '# 안녕');
    assert.equal(one.suggestions[0].note, '인사를 고침');

    const note = await tool(job.run_token, 'room_comment', {
      body: '제목을 더 짧게',
      item_version_id: first.versions[0].id,
      anchor: { line: 1 },
    });
    assert.equal(note.byKind, 'agent');

    const board = ok(await api.get(`/api/rooms/${r.id}/board`, owner));
    assert.equal(board.items.length, 1);
    assert.equal(board.items[0].versions[0].byKind, 'agent');
    assert.equal(board.comments.length, 1);

    // 모양이 틀린 입력: 글과 결과물 둘 다 · 새 글에 제목 없음
    assert.match(
      (await call(job.run_token, 'room_put', { body: 'x', output_id: randomUUID() })).error,
      /하나만/,
    );
    assert.match((await call(job.run_token, 'room_put', { body: 'x' })).error, /제목/);
  });

  test('작업 없는 대화는 no_room. 다른 작업의 결과물은 있는지도 알리지 않는다', async () => {
    const other = await room();
    const owned = ok(
      await api.request('POST', `/api/rooms/${other.id}/posts`, owner, {
        requestId: randomUUID(),
        title: '주인 글',
        body: '본문',
      }),
      201,
    );
    const chat = await open('작업 없이');
    const job = await turnOf(chat.id);
    assert.match((await call(job.run_token, 'room')).error, /작업장의 작업이 없어요/);

    const mine = await open('다른 작업', { roomId: (await room()).id });
    const turn = await turnOf(mine.id);
    assert.match((await call(turn.run_token, 'room', { item_id: owned.id })).error, /없는 결과물/);
    assert.match(
      (await call(turn.run_token, 'room_put', { item_id: owned.id, body: '덮기' })).error,
      /없는 결과물/,
    );
  });

  test('하위 작업이 작업을 물려받고, 자기 아래 일이 낸 결과물만 올린다', async () => {
    const r = await room('design');
    const chat = await open('시안을 만들어 줘', { roomId: r.id });
    const turn = await turnOf(chat.id);
    // 다른 시험이 멈춘 역할 에이전트에 기대지 않게 새 에이전트에게 맡긴다
    const maker = ok(
      await api.request('POST', '/api/agents', owner, {
        requestId: randomUUID(),
        name: `시안 ${randomUUID().slice(0, 6)}`,
        tool: 'claude',
        scopes: ['read_public'],
      }),
      201,
    );
    const delegated = await tool(turn.run_token, 'delegate_task', {
      subtasks: [
        { request_id: 'a', title: '시안', instruction: '시안 하나', to_agent_id: maker.id },
      ],
    });
    const sub = { id: String(delegated.subtasks[0].task_id) };
    const subJob = await jobOf((j) => j.task.id === sub.id);
    assert.equal((await tool(subJob.run_token, 'room')).room.id, r.id);

    const draft = await made(sub.id, '시안.html');
    const stranger = await made(turn.task.id, '위 작업.html');
    // 아래 일은 위 작업의 결과물을 올리지 못한다
    assert.match(
      (await call(subJob.run_token, 'room_put', { output_id: stranger })).error,
      /이 일이 낸 결과물이 아니에요/,
    );
    const { item: put } = await tool(subJob.run_token, 'room_put', { output_id: draft });
    assert.equal(put.kind, 'draft');
    // 위 작업은 아래 일이 낸 것도 올린다 (시안은 제안이 아니라 새 판)
    const more = await tool(turn.run_token, 'room_put', { item_id: put.id, output_id: draft });
    assert.equal(more.item.versions.length, 2);
    assert.equal(more.suggestion, null);
    // 디자인 작업에는 글도 둔다 (C: 글 작업을 디자인 작업에 합쳤다)
    const text = await tool(turn.run_token, 'room_put', { title: '글', body: '본문' });
    assert.equal(text.item.kind, 'post');

    // 보관한 작업은 읽기만
    const now = ok(await api.get(`/api/rooms/${r.id}`, owner));
    ok(
      await api.request('PATCH', `/api/rooms/${r.id}`, owner, {
        version: now.room.version,
        archived: true,
      }),
    );
    assert.equal((await tool(turn.run_token, 'room')).room.archived, true);
    assert.match(
      (await call(turn.run_token, 'room_comment', { body: '늦은 말' })).error,
      /보관한 작업/,
    );
  });

  test('Moda 에이전트가 프로젝트에 작업을 연다 (C2): 같은 request_id는 하나, 하루 10개, 다른 에이전트는 못 연다', async () => {
    const project = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        kind: 'repo',
        name: '열기 시험',
        slug: `open-${randomUUID().slice(0, 6)}`,
        repoId: randomUUID(),
      }),
      201,
    );
    const chat = await open('이 프로젝트에 코드 작업 하나 열어 줘');
    const turn = await turnOf(chat.id);
    assert.deepEqual(
      (await tool(turn.run_token, 'project_rooms', { project_id: project.id })).rooms,
      [],
    );

    const args = {
      request_id: randomUUID(),
      project_id: project.id,
      kind: 'code',
      name: '결제 고치기',
      goal: '결제 실패 줄이기',
    };
    const opened = await tool(turn.run_token, 'room_open', args);
    assert.equal(opened.kind, 'code');
    assert.equal(opened.openedBy, 'agent');
    assert.equal((await tool(turn.run_token, 'room_open', args)).id, opened.id);
    // 회차에 연 작업 카드 (2026-12-07): 그 회차에 연 작업이 대화 상세에 보인다
    const detail = ok(await api.get(`/api/chats/${chat.id}`, owner)) as { turns: Json[] };
    assert.deepEqual(detail.turns.at(-1)?.rooms, [
      { id: opened.id, name: '결제 고치기', kind: 'code', state: 'active', link: null },
    ]);
    // PR 링크를 남기면 카드가 그 PR을 여는 곳으로 싣는다
    const pr = 'https://github.com/acme/shop/pull/7';
    ok(
      await api.request('POST', `/api/rooms/${opened.id}/links`, owner, {
        requestId: randomUUID(),
        title: 'PR #7',
        kind: 'pull_request',
        url: pr,
      }),
      201,
    );
    const again = ok(await api.get(`/api/chats/${chat.id}`, owner)) as { turns: Json[] };
    assert.equal((((again.turns.at(-1) as Json).rooms as Json[])[0] as Json).link, pr);
    const rooms = (await tool(turn.run_token, 'project_rooms', { project_id: project.id }))
      .rooms as Json[];
    assert.deepEqual(
      rooms.map((r) => [r.id, r.opened_by]),
      [[opened.id, 'agent']],
    );
    const { notifications } = ok(await api.get('/api/notifications', owner)) as {
      notifications: Json[];
    };
    assert.ok(notifications.some((n) => n.title === 'Moda 에이전트가 작업을 열었어요'));
    // 코드 작업은 저장소 프로젝트에만, 디자인 작업은 어디에나
    const plain = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        kind: 'plain',
        name: '저장소 없음',
        slug: `plain-${randomUUID().slice(0, 6)}`,
      }),
      201,
    );
    assert.match(
      (
        await call(turn.run_token, 'room_open', {
          ...args,
          request_id: randomUUID(),
          project_id: plain.id,
        })
      ).error,
      /저장소가 있는 프로젝트/,
    );

    // 다른 에이전트(하위 작업)는 열지 못한다
    const maker = ok(
      await api.request('POST', '/api/agents', owner, {
        requestId: randomUUID(),
        name: `열기 ${randomUUID().slice(0, 6)}`,
        tool: 'claude',
        scopes: ['read_public'],
      }),
      201,
    );
    const delegated = await tool(turn.run_token, 'delegate_task', {
      subtasks: [
        { request_id: 'a', title: '살피기', instruction: '살피기', to_agent_id: maker.id },
      ],
    });
    const sub = await jobOf((j) => j.task.id === String(delegated.subtasks[0].task_id));
    assert.match(
      (
        await call(sub.run_token, 'room_open', {
          ...args,
          request_id: randomUUID(),
          kind: 'design',
        })
      ).error,
      /Moda 에이전트만/,
    );

    // 하루 10개: 이미 연 하나 + 9개면 다음은 막힌다
    await db.sql`
      INSERT INTO workshop.rooms (id, space_id, kind, name, opened_by)
      SELECT platform.uuid_v7(), space_id, 'design', '채우기', 'agent'
      FROM workshop.rooms, generate_series(1, 9) WHERE id = ${opened.id}`;
    assert.match(
      (
        await call(turn.run_token, 'room_open', {
          ...args,
          request_id: randomUUID(),
          kind: 'design',
        })
      ).error,
      /하루 10개/,
    );
  });
  test('Moda 에이전트가 앞 작업의 버전을 다음 작업에 넘긴다 (H): 받은 작업의 일 · room에 received', async () => {
    const project = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        kind: 'plain',
        name: '넘김 시험',
        slug: `hand-${randomUUID().slice(0, 6)}`,
      }),
      201,
    );
    const mk = async (name: string) =>
      ok(
        await api.request('POST', '/api/rooms', owner, {
          requestId: randomUUID(),
          kind: 'design',
          name,
          projectId: project.id,
        }),
        201,
      );
    const a = await mk('조사');
    const b = await mk('시안');
    const item = ok(
      await api.request('POST', `/api/rooms/${a.id}/posts`, owner, {
        requestId: randomUUID(),
        title: '조사 결과',
        body: '경쟁 서비스 셋',
      }),
      201,
    );
    const v = String(item.versions[0].id);

    const turn = await turnOf((await open('조사를 시안 작업에 넘겨 줘')).id);
    const args = {
      request_id: randomUUID(),
      from_room_id: a.id,
      item_version_id: v,
      to_room_id: b.id,
      note: '셋 다 보기',
    };
    const handed = await tool(turn.run_token, 'room_handoff', args);
    assert.equal(handed.byKind, 'agent');
    assert.equal((await tool(turn.run_token, 'room_handoff', args)).id, handed.id);
    const { notifications } = ok(await api.get('/api/notifications', owner)) as {
      notifications: Json[];
    };
    assert.ok(notifications.some((n) => n.title === 'Moda 에이전트가 버전을 넘겼어요'));

    // 받은 작업의 일: next_jobs의 room.received와 MCP room의 received
    const chat = await open('시안 이어 가기', { roomId: b.id });
    const job = await turnOf(chat.id);
    assert.deepEqual(
      job.room.received.map((r: Json) => [r.from_room.name, r.version.id, r.note, r.body]),
      [['조사', v, '셋 다 보기', '경쟁 서비스 셋']],
    );
    const seen = await tool(job.run_token, 'room');
    assert.equal(seen.received[0].item.title, '조사 결과');
    // 넘긴 작업의 room에는 없다
    const back = await turnOf((await open('조사 이어 가기', { roomId: a.id })).id);
    assert.deepEqual((await tool(back.run_token, 'room')).received, []);
  });
});
