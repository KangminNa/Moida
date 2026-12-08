import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { Database, OutboxWorker } from '../../platform';

// 일감 (docs/운영.md 13.3 · 13.5 P3). 관리자: api/projects/:id/work-items(목록 · 만들기) · api/work-items/:id(하나 · 고치기).
// 에이전트: MCP work_items · work_item(read_all) · work_item_advance(작업 토큰, 그 작업의 프로젝트 일감만).
// 단계는 건너뛰지 못하고 되돌아갈 수 있으며, 배포(ship)는 관리자 승인 뒤에 서버가 넘긴다 (원칙 7).
// 맡길 때 work_item_id를 적으면 하위 작업의 payload에 남고, 일을 빌려 줄 때 next_jobs의 work_item으로 간다.
// 보는 사람별: 방문자 · write 기기 · 주인 · 다른 프로젝트 대화의 작업 토큰 · 그 프로젝트 대화의 작업 토큰

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writer: Readonly<Record<string, string>>;
let runner: string;
let db: Database;
const mark = randomUUID().slice(0, 8);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}
const drain = async () => {
  const worker = api.service(OutboxWorker);
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
};
async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', {
    name,
    arguments: await DesignPlan.before(api, token, name, args),
  });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as Json;
  return result.isError
    ? { ok: false, text: JSON.stringify(result.content), body: {} as Json }
    : { ok: true, text: '', body: (result.structuredContent ?? {}) as Json };
}
const newProject = async (slug: string) =>
  ok(
    await api.request('POST', '/api/projects', owner, {
      requestId: randomUUID(),
      name: `일감 ${slug}`,
      slug: `${slug}-${mark}`,
      repoId: randomUUID(),
    }),
    201,
  );
const newItem = async (projectId: string, body: Json = {}) =>
  ok(
    await api.request('POST', `/api/projects/${projectId}/work-items`, owner, {
      requestId: randomUUID(),
      title: '로그인 오류',
      kind: 'bug',
      ...body,
    }),
    201,
  );
const read = async (id: string) => ok(await api.get(`/api/work-items/${id}`, owner));

/** 그 프로젝트의 대화를 열고 대표의 회차를 빌린다 */
async function turnIn(projectId: string): Promise<Json> {
  const chat = ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '일감 진행',
      projectId,
    }),
    201,
  );
  for (let round = 0; round < 10; round++) {
    const jobs = ((await tool(runner, 'next_jobs', { limit: 5 })).body.jobs ?? []) as Json[];
    const turn = jobs.find((j) => j.task.payload.chat?.chatId === chat.id);
    if (turn) return turn;
    if (jobs.length === 0) break;
  }
  throw new Error('회차를 빌리지 못했어요');
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'work-item-writer')}` };
  runner = await api.connectDevice(owner, 'work-item-runner');
  const { devices } = ok(await api.get('/api/devices', owner));
  const device = (devices as Json[]).find((d) => d.name === 'work-item-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...new Set([...device.scopes, 'run', 'read_all'])],
      version: device.version,
    }),
  );
  // 다른 테스트 파일이 남긴 열린 일 · 멈춘 역할 에이전트가 이 파일의 일 빌리기를 막지 않게
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  await db.sql`UPDATE task.agents SET status = 'active' WHERE deleted_at IS NULL`;
});
after(() => api.close());

describe('work-item (/api/projects/:id/work-items · /api/work-items)', () => {
  test('방문자와 write 기기는 보지도 만들지도 고치지도 못한다 (403)', async () => {
    const project = await newProject('guard');
    const mine = await newItem(project.id);
    for (const headers of [{}, writer]) {
      for (const [method, path, body] of [
        ['GET', `/api/projects/${project.id}/work-items`, undefined],
        [
          'POST',
          `/api/projects/${project.id}/work-items`,
          { requestId: randomUUID(), title: 'x', kind: 'bug' },
        ],
        ['GET', `/api/work-items/${mine.id}`, undefined],
        ['PATCH', `/api/work-items/${mine.id}`, { version: mine.version, title: '막힘' }],
      ] as const) {
        const res = await api.request(method, path, TestUser.visitor, body, headers);
        assert.equal(res.status, 403, `${method} ${path}: ${res.text}`);
      }
    }
  });

  test('주인은 만들고(같은 requestId는 한 번) 목록 · 하나로 보고 고친다. 낡은 version은 409', async () => {
    const project = await newProject('owner');
    const requestId = randomUUID();
    const body = {
      requestId,
      title: '결제 화면',
      kind: 'feature',
      description: '카드 결제를 붙인다',
      doneWhen: ['결제가 된다', '실패하면 안내한다'],
    };
    const path = `/api/projects/${project.id}/work-items`;
    const made = ok(await api.request('POST', path, owner, body), 201);
    const again = ok(await api.request('POST', path, owner, body), 201);
    assert.equal(again.id, made.id, '같은 requestId는 처음 것');
    assert.deepEqual(
      [made.projectId, made.status, made.stage, made.stages, made.doneWhen, made.tasks],
      [project.id, 'waiting', null, [], body.doneWhen, 0],
    );
    const list = ok(await api.get(path, owner)).items as Json[];
    assert.deepEqual(
      list.map((i) => i.id),
      [made.id],
    );
    assert.deepEqual((await read(made.id)).taskList, []);

    const moved = ok(
      await api.request('PATCH', `/api/work-items/${made.id}`, owner, {
        version: made.version,
        status: 'active',
        stages: ['design', 'build'],
      }),
    );
    assert.deepEqual([moved.status, moved.stage, moved.stagesBy], ['active', 'design', 'owner']);
    const stale = await api.request('PATCH', `/api/work-items/${made.id}`, owner, {
      version: made.version,
      title: '늦은 고치기',
    });
    assert.equal(stale.status, 409, stale.text);
    const bad = await api.request('PATCH', `/api/work-items/${made.id}`, owner, {
      version: moved.version,
      stage: 'ship',
    });
    assert.equal(bad.status, 422, '목록에 없는 단계');
    const wrongKind = await api.request('POST', path, owner, {
      requestId: randomUUID(),
      title: 'x',
      kind: 'idea',
    });
    assert.equal(wrongKind.status, 422, wrongKind.text);
    const missing = await api.request('POST', `/api/projects/${randomUUID()}/work-items`, owner, {
      requestId: randomUUID(),
      title: 'x',
      kind: 'bug',
    });
    assert.equal(missing.status, 404, missing.text);
  });

  test('에이전트: 다른 프로젝트 일감은 403, 단계는 하나씩, ship은 승인 뒤, 위임하면 next_jobs의 work_item', async () => {
    const project = await newProject('agent');
    const other = await newProject('other');
    const item = await newItem(project.id, { doneWhen: ['401로 답한다'] });
    const foreign = await newItem(other.id);
    const turn = await turnIn(project.id);
    const token = String(turn.run_token);

    const listed = await tool(token, 'work_items', { project_id: project.id });
    assert.equal(listed.ok, true, listed.text);
    assert.deepEqual(
      (listed.body.items as Json[]).map((i) => i.id),
      [item.id],
    );
    const one = await tool(token, 'work_item', { id: item.id });
    assert.deepEqual(one.body.done_when, ['401로 답한다']);

    const notMine = await tool(token, 'work_item_advance', {
      request_id: 'a0',
      work_item_id: foreign.id,
    });
    assert.equal(notMine.ok, false);
    assert.match(notMine.text, /프로젝트 일감이 아니에요/);

    const first = await tool(token, 'work_item_advance', {
      request_id: 'a1',
      work_item_id: item.id,
      stages: ['build', 'test', 'ship'],
    });
    assert.equal(first.ok, true, first.text);
    assert.deepEqual([first.body.stage, first.body.moved], ['build', true]);
    const replay = await tool(token, 'work_item_advance', {
      request_id: 'a1',
      work_item_id: item.id,
    });
    assert.equal(replay.body.stage, 'build', '같은 request_id는 한 번');
    const skip = await tool(token, 'work_item_advance', {
      request_id: 'a2',
      work_item_id: item.id,
      to: 'ship',
    });
    assert.equal(skip.ok, false);
    assert.match(skip.text, /건너뛸 수 없어요/);

    // 위임: work_item_id가 하위 작업에 남고 빌린 일의 work_item으로 간다
    const delegated = await tool(token, 'delegate_task', {
      subtasks: [
        {
          request_id: 'fix',
          title: '로그인 고치기',
          instruction: '틀린 비밀번호에 401로 답하게 고쳐 주세요',
          role: 'researcher',
          work_item_id: item.id,
        },
      ],
    });
    assert.equal(delegated.ok, true, delegated.text);
    const [sub] =
      await db.sql`SELECT id, payload FROM task.tasks WHERE parent_id = ${turn.task.id}`;
    assert.equal((sub as Json).payload.work_item_id, item.id);
    let leased: Json | undefined;
    for (let round = 0; round < 10 && !leased; round++) {
      const jobs = ((await tool(runner, 'next_jobs', { limit: 5 })).body.jobs ?? []) as Json[];
      leased = jobs.find((j) => j.task.id === (sub as Json).id);
      if (jobs.length === 0) break;
    }
    assert.ok(leased, '하위 작업을 빌리지 못했다');
    assert.deepEqual(
      [leased.work_item?.id, leased.work_item?.stage, leased.work_item?.done_when],
      [item.id, 'build', ['401로 답한다']],
    );
    const counted = await read(item.id);
    assert.equal(counted.tasks, 1);
    assert.equal(counted.taskList[0].id, (sub as Json).id);

    const back = await tool(String(leased.run_token), 'work_item_advance', {
      request_id: 'b1',
      work_item_id: item.id,
    });
    assert.equal(back.body.stage, 'test', '하위 작업의 토큰도 그 프로젝트의 일감을 넘긴다');

    // 배포: 넘기지 않고 승인을 올린다 → 관리자가 승인하면 서버가 ship으로
    const ship = await tool(token, 'work_item_advance', {
      request_id: 'a3',
      work_item_id: item.id,
      note: '테스트 통과',
    });
    assert.equal(ship.ok, true, ship.text);
    assert.deepEqual([ship.body.stage, ship.body.moved], ['test', false]);
    const approvalId = String(ship.body.proposed_approval_id);
    const pending = ok(await api.get(`/api/approvals/${approvalId}`, owner));
    ok(
      await api.request('POST', `/api/approvals/${approvalId}/decide`, owner, {
        version: pending.version,
        decision: 'approve',
      }),
    );
    await drain();
    assert.equal((await read(item.id)).stage, 'ship');
    const done = await tool(token, 'work_item_advance', {
      request_id: 'a4',
      work_item_id: item.id,
      done: true,
    });
    assert.equal(done.ok, true, done.text);
    const closed = await read(item.id);
    assert.deepEqual([closed.status, closed.stage], ['done', 'ship']);
    assert.ok(closed.closedAt);
  });
  test('설계서 (P8): 방문자 · write 기기는 못 보고 못 쓴다, 주인은 판을 쌓는다 (낡은 판 409)', async () => {
    const project = await newProject('spec-owner');
    const item = await newItem(project.id);
    for (const headers of [{}, writer]) {
      const seen = await api.request(
        'GET',
        `/api/work-items/${item.id}/specs`,
        TestUser.visitor,
        undefined,
        headers,
      );
      assert.ok([401, 403].includes(seen.status), seen.text);
      const wrote = await api.request(
        'POST',
        `/api/work-items/${item.id}/specs`,
        TestUser.visitor,
        { requestId: randomUUID(), body: '## 범위', baseRevision: 0 },
        headers,
      );
      assert.ok([401, 403].includes(wrote.status), wrote.text);
    }
    const requestId = randomUUID();
    const first = ok(
      await api.request('POST', `/api/work-items/${item.id}/specs`, owner, {
        requestId,
        body: '## 범위\n- 로그인',
        baseRevision: 0,
      }),
      201,
    );
    assert.deepEqual([first.revision, first.by], [1, 'owner']);
    const again = ok(
      await api.request('POST', `/api/work-items/${item.id}/specs`, owner, {
        requestId,
        body: '## 범위\n- 로그인',
        baseRevision: 0,
      }),
      201,
    );
    assert.equal(again.revision, 1, '같은 requestId는 한 번');
    const stale = await api.request('POST', `/api/work-items/${item.id}/specs`, owner, {
      requestId: randomUUID(),
      body: '다른 판',
      baseRevision: 0,
    });
    assert.equal(stale.status, 409, stale.text);
    const empty = await api.request('POST', `/api/work-items/${item.id}/specs`, owner, {
      requestId: randomUUID(),
      body: '   ',
      baseRevision: 1,
    });
    assert.equal(empty.status, 422, empty.text);
    assert.equal((await read(item.id)).specRevision, 1);
  });

  test('설계서 (P8): Moda만 쓰고, 설계서 없이는 개발로 못 넘기며, 관리자 판 위는 승인 뒤에 쌓인다', async () => {
    const project = await newProject('spec-agent');
    const item = await newItem(project.id, { stages: ['architect', 'build', 'test'] });
    const turn = await turnIn(project.id);
    const token = String(turn.run_token);

    const start = await tool(token, 'work_item_advance', {
      request_id: 's0',
      work_item_id: item.id,
    });
    assert.equal(start.body.stage, 'architect', start.text);
    const early = await tool(token, 'work_item_advance', {
      request_id: 's1',
      work_item_id: item.id,
    });
    assert.equal(early.ok, false);
    assert.match(early.text, /설계서가 먼저/);

    // 코드 · 만들기는 완료 조건과 함께 맡긴다 (brief_required)
    const bare = await tool(token, 'delegate_task', {
      subtasks: [
        {
          request_id: 'm1',
          title: '시안',
          instruction: '만들어 주세요',
          kind: 'make',
          role: 'designer',
        },
      ],
    });
    assert.equal(bare.ok, false);
    assert.match(bare.text, /done_when/);

    // 설계서는 Moda만: 하위 작업의 토큰은 lead_only
    const sub = await tool(token, 'delegate_task', {
      subtasks: [
        {
          request_id: 'r1',
          title: '현황 조사',
          instruction: '지금 로그인 흐름을 조사해 주세요',
          role: 'researcher',
          work_item_id: item.id,
        },
      ],
    });
    assert.equal(sub.ok, true, sub.text);

    const wrote = await tool(token, 'work_item_spec', {
      request_id: 'w1',
      work_item_id: item.id,
      body: '## 범위\n- 로그인 오류',
      base_revision: 0,
    });
    assert.equal(wrote.ok, true, wrote.text);
    assert.deepEqual([wrote.body.revision, wrote.body.proposed_approval_id], [1, null]);
    const replay = await tool(token, 'work_item_spec', {
      request_id: 'w1',
      work_item_id: item.id,
      body: '다른 글',
      base_revision: 0,
    });
    assert.equal(replay.body.revision, 1, '같은 request_id는 한 번');
    const stale = await tool(token, 'work_item_spec', {
      request_id: 'w2',
      work_item_id: item.id,
      body: '낡은 판 위',
      base_revision: 0,
    });
    assert.equal(stale.ok, false);
    assert.match(stale.text, /마지막 판은 1/);
    const readBack = await tool(token, 'work_item', { id: item.id });
    assert.equal(readBack.body.spec.revision, 1);

    const [child] = await db.sql`SELECT id FROM task.tasks WHERE parent_id = ${turn.task.id}`;
    let leased: Json | undefined;
    for (let round = 0; round < 10 && !leased; round++) {
      const jobs = ((await tool(runner, 'next_jobs', { limit: 5 })).body.jobs ?? []) as Json[];
      leased = jobs.find((j) => j.task.id === (child as Json).id);
      if (jobs.length === 0) break;
    }
    assert.ok(leased, '하위 작업을 빌리지 못했다');
    assert.deepEqual(
      [leased.work_item?.spec?.revision, leased.work_item?.spec?.by],
      [1, 'agent'],
      '일을 빌려 줄 때 마지막 설계서를 싣는다',
    );
    const notLead = await tool(String(leased.run_token), 'work_item_spec', {
      request_id: 'x1',
      work_item_id: item.id,
      body: '내가 쓴 설계',
      base_revision: 1,
    });
    assert.equal(notLead.ok, false);
    assert.match(notLead.text, /Moda 에이전트가 직접/);

    const moved = await tool(token, 'work_item_advance', {
      request_id: 's2',
      work_item_id: item.id,
    });
    assert.equal(moved.body.stage, 'build', moved.text);

    // 관리자가 고친 판 위의 Moda 판은 승인으로 → 승인하면 Moda의 판으로 쌓인다
    ok(
      await api.request('POST', `/api/work-items/${item.id}/specs`, owner, {
        requestId: randomUUID(),
        body: '## 범위\n- 로그인 오류\n- 비밀번호 찾기는 빼요',
        baseRevision: 1,
      }),
      201,
    );
    const held = await tool(token, 'work_item_spec', {
      request_id: 'w3',
      work_item_id: item.id,
      body: '## 범위\n- 로그인 오류\n## 인터페이스\n- POST /login',
      base_revision: 2,
    });
    assert.equal(held.ok, true, held.text);
    assert.equal(held.body.revision, null);
    const approvalId = String(held.body.proposed_approval_id);
    const pending = ok(await api.get(`/api/approvals/${approvalId}`, owner));
    ok(
      await api.request('POST', `/api/approvals/${approvalId}/decide`, owner, {
        version: pending.version,
        decision: 'approve',
      }),
    );
    await drain();
    const { specs } = ok(await api.get(`/api/work-items/${item.id}/specs`, owner));
    assert.deepEqual(
      (specs as Json[]).map((x) => [x.revision, x.by]),
      [
        [3, 'agent'],
        [2, 'owner'],
        [1, 'agent'],
      ],
    );
  });

  test('설계서 (P8): 설계 단계가 있는 일감의 개발 이후 코드 일은 설계서가 있어야 맡긴다', async () => {
    const project = await newProject('spec-code');
    const item = await newItem(project.id, { stages: ['architect', 'build'] });
    const now = await read(item.id);
    ok(
      await api.request('PATCH', `/api/work-items/${item.id}`, owner, {
        version: now.version,
        status: 'active',
        stage: 'build',
      }),
    );
    const turn = await turnIn(project.id);
    const blocked = await tool(String(turn.run_token), 'delegate_task', {
      subtasks: [
        {
          request_id: 'c1',
          title: '로그인 고치기',
          instruction: '고쳐 주세요',
          kind: 'code',
          role: 'developer',
          work_item_id: item.id,
          done_when: ['401로 답한다'],
        },
      ],
    });
    assert.equal(blocked.ok, false);
    assert.match(blocked.text, /설계서가 먼저/);
  });

  test('위임의 room_id (G3): 없는 작업은 거절, 고른 작업은 하위 작업의 payload.room_id가 되어 그 작업의 도구가 열린다', async () => {
    const project = await newProject('room-pick');
    const room = ok(
      await api.request('POST', '/api/rooms', owner, {
        requestId: randomUUID(),
        kind: 'design',
        name: '시안 작업',
        projectId: project.id,
      }),
      201,
    );
    const turn = await turnIn(project.id);
    const token = String(turn.run_token);
    const order = (roomId: string) => ({
      subtasks: [
        {
          request_id: `draw-${roomId.slice(0, 8)}`,
          title: '시안 자료',
          instruction: '첫 화면 시안의 참고 자료',
          role: 'researcher',
          room_id: roomId,
        },
      ],
    });
    const missing = await tool(token, 'delegate_task', order(randomUUID()));
    assert.equal(missing.ok, false);
    assert.match(missing.text, /없거나 보관한 작업/);
    const delegated = await tool(token, 'delegate_task', order(room.id));
    assert.equal(delegated.ok, true, delegated.text);
    const [sub] =
      await db.sql`SELECT id, payload FROM task.tasks WHERE parent_id = ${turn.task.id}`;
    assert.equal((sub as Json).payload.room_id, room.id);
    let leased: Json | undefined;
    for (let round = 0; round < 10 && !leased; round++) {
      const jobs = ((await tool(runner, 'next_jobs', { limit: 5 })).body.jobs ?? []) as Json[];
      leased = jobs.find((j) => j.task.id === (sub as Json).id);
      if (jobs.length === 0) break;
    }
    assert.ok(leased, '하위 작업을 빌리지 못했다');
    const seen = await tool(String(leased.run_token), 'room', {});
    assert.equal(seen.ok, true, seen.text);
    assert.equal(seen.body.room?.id ?? seen.body.id, room.id);
  });
});
