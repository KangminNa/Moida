import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database } from '../../platform';

// 프로젝트 (docs/운영.md 13.2, P1): 보는 사람별 결과 (방문자 · write 기기 · 주인),
// 앱마다 앱 프로젝트 하나(app.app.changed), 대화의 프로젝트와 일에 실리는 지도(next_jobs의 project), AI의 읽기(MCP projects · project)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
/** write 권한을 준 기기의 Bearer 머리글. 관리 일은 이 기기에게도 막혀야 한다 */
let writer: Readonly<Record<string, string>>;
let runner: string;
const mark = randomUUID().slice(0, 8);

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

/** 종류를 빼면 저장소 프로젝트라 저장소 id를 함께 보낸다 (K3a: 저장소 프로젝트는 저장소가 꼭 있다) */
const create = (body: Json, as = owner, headers: Record<string, string> = {}) =>
  api.request(
    'POST',
    '/api/projects',
    as,
    { requestId: randomUUID(), ...(body.kind ? {} : { repoId: randomUUID() }), ...body },
    headers,
  );

async function projects(): Promise<Json[]> {
  return ok(await api.get('/api/projects', owner)).items as Json[];
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'project-writer')}` };
  runner = await api.connectDevice(owner, 'project-runner');
  const { devices } = ok(await api.get('/api/devices', owner));
  const device = (devices as Json[]).find((d) => d.name === 'project-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...new Set([...device.scopes, 'run', 'read_all'])],
      version: device.version,
    }),
  );
});
after(() => api.close());

describe('project (/api/projects)', () => {
  test('방문자와 write 기기는 보지도 만들지도 고치지도 못한다 (403)', async () => {
    const mine = ok(await create({ name: '막을 것', slug: `guard-${mark}` }), 201);
    for (const headers of [{}, writer]) {
      const as = TestUser.visitor;
      for (const [method, path, body] of [
        ['GET', '/api/projects', undefined],
        ['GET', `/api/projects/${mine.id}`, undefined],
        ['POST', '/api/projects', { requestId: randomUUID(), name: '막힘', slug: 'blocked' }],
        ['PATCH', `/api/projects/${mine.id}`, { version: mine.version, name: '막힘' }],
        ['DELETE', `/api/projects/${mine.id}`, { version: mine.version }],
      ] as const) {
        const res = await api.request(method, path, as, body, headers);
        assert.equal(res.status, 403, `${method} ${path}: ${res.text}`);
      }
    }
  });

  test('주인은 저장소 프로젝트를 만들고(같은 requestId는 한 번) 목록 · 하나로 본다', async () => {
    const requestId = randomUUID();
    const body = {
      requestId,
      name: '쇼핑몰',
      slug: `shop-${mark}`,
      description: '주문 받는 웹',
      repoId: randomUUID(),
    };
    const made = ok(await api.request('POST', '/api/projects', owner, body), 201);
    const again = ok(await api.request('POST', '/api/projects', owner, body), 201);
    assert.equal(again.id, made.id, '같은 requestId는 처음 것');
    assert.deepEqual(
      [made.kind, made.name, made.slug, made.description, made.repoId],
      ['repo', '쇼핑몰', `shop-${mark}`, '주문 받는 웹', body.repoId],
    );
    assert.deepEqual(
      [made.map, made.stack, made.commands, made.deploy, made.archivedAt],
      ['', [], {}, 'none', null],
    );
    assert.ok((await projects()).some((p) => p.id === made.id));
    assert.equal(ok(await api.get(`/api/projects/${made.id}`, owner)).slug, made.slug);
    assert.equal((await api.get(`/api/projects/${randomUUID()}`, owner)).status, 404);
  });

  test('version을 맞춰 지도 · 스택 · 명령 · 배포를 고친다. 늦은 쓰기는 409', async () => {
    const made = ok(await create({ name: '고칠 것', slug: `edit-${mark}` }), 201);
    const changed = ok(
      await api.request('PATCH', `/api/projects/${made.id}`, owner, {
        version: made.version,
        name: '고친 것',
        map: '# 구조\napps/web 화면, apps/server API',
        stack: ['Next.js', 'Postgres'],
        commands: { test: 'pnpm test', build: 'pnpm build' },
        deploy: 'ci',
      }),
    );
    assert.deepEqual(
      [changed.name, changed.stack, changed.commands, changed.deploy],
      ['고친 것', ['Next.js', 'Postgres'], { test: 'pnpm test', build: 'pnpm build' }, 'ci'],
    );
    assert.match(changed.map, /apps\/web/);
    assert.equal(changed.version, made.version + 1);
    const stale = await api.request('PATCH', `/api/projects/${made.id}`, owner, {
      version: made.version,
      name: '늦은 고침',
    });
    assert.equal(stale.status, 409, '늦은 쓰기는 덮지 않는다');
  });

  test('모양 · 규칙이 틀리면 400 · 422, 같은 주소는 409', async () => {
    assert.equal((await create({ name: '', slug: `empty-${mark}` })).status, 400);
    assert.equal((await create({ name: '대문자', slug: 'Bad_Slug' })).status, 422);
    const made = ok(await create({ name: '하나', slug: `same-${mark}` }), 201);
    assert.equal((await create({ name: '둘', slug: `same-${mark}` })).status, 409);
    for (const changes of [
      { deploy: 'ftp' },
      { map: 'x'.repeat(20001) },
      { stack: Array.from({ length: 13 }, (_, i) => `s${i}`) },
      { commands: { 'Bad Name': 'ls' } },
      { commands: { test: 'a\nb' } },
    ]) {
      const res = await api.request('PATCH', `/api/projects/${made.id}`, owner, {
        version: made.version,
        ...changes,
      });
      assert.ok([400, 422].includes(res.status), `${JSON.stringify(changes)}: ${res.text}`);
    }
  });

  test('보관하면 목록에서 빠지고 주소를 다시 쓸 수 있다. 보관한 것은 고치지 못한다', async () => {
    const slug = `gone-${mark}`;
    const made = ok(await create({ name: '보관할 것', slug }), 201);
    const archived = await api.request('DELETE', `/api/projects/${made.id}`, owner, {
      version: made.version,
    });
    assert.ok([200, 204].includes(archived.status), archived.text);
    assert.equal(
      (await projects()).some((p) => p.id === made.id),
      false,
    );
    const seen = ok(await api.get(`/api/projects/${made.id}`, owner));
    assert.ok(seen.archivedAt, '하나로는 보관한 것도 읽는다');
    const edit = await api.request('PATCH', `/api/projects/${made.id}`, owner, {
      version: seen.version,
      name: '되살리기',
    });
    assert.equal(edit.status, 422);
    ok(await create({ name: '같은 주소로 새로', slug }), 201);
  });
});

describe('대화의 프로젝트 · 일에 실리는 지도 · AI의 읽기', () => {
  test('대화는 살아 있는 프로젝트로만 연다', async () => {
    const open = (body: Json) =>
      api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '안녕하세요',
        ...body,
      });
    assert.equal((await open({ projectId: randomUUID() })).status, 404);
    const gone = ok(await create({ name: '보관', slug: `chat-gone-${mark}` }), 201);
    await api.request('DELETE', `/api/projects/${gone.id}`, owner, { version: gone.version });
    assert.equal((await open({ projectId: gone.id })).status, 404);

    const project = ok(await create({ name: '대화용', slug: `chat-${mark}` }), 201);
    const chat = ok(await open({ projectId: project.id }), 201);
    assert.equal(chat.projectId, project.id);
    // 대화 시작 = 프로젝트 시작 (2026-12-07): 고르지 않으면 새 일반 프로젝트에 묶인다
    const fresh = ok(await open({}), 201).projectId;
    assert.ok(fresh !== null && fresh !== project.id);
    // 대화 목록을 프로젝트로 거른다 (콘솔 K1: 프로젝트 판 옆의 Moda 대화 칸)
    const listed = ok(await api.get(`/api/chats?projectId=${project.id}`, owner));
    assert.deepEqual(
      listed.chats.map((c: Json) => c.id),
      [chat.id],
    );
    assert.equal((await api.get('/api/chats?projectId=글자', owner)).status, 400);
  });

  test('지도가 있는 프로젝트의 대화 일에는 next_jobs의 project가 실린다', async () => {
    const made = ok(await create({ name: '지도 있는 것', slug: `map-${mark}` }), 201);
    const project = ok(
      await api.request('PATCH', `/api/projects/${made.id}`, owner, {
        version: made.version,
        map: '서버는 apps/server, 테스트는 pnpm test',
        stack: ['NestJS'],
        commands: { test: 'pnpm test' },
      }),
    );
    const empty = ok(await create({ name: '지도 없는 것', slug: `nomap-${mark}` }), 201);
    for (const projectId of [project.id, empty.id])
      ok(
        await api.request('POST', '/api/chats', owner, {
          requestId: randomUUID(),
          message: `일해 주세요 ${projectId}`,
          projectId,
        }),
        201,
      );
    const seen = new Map<string, Json>();
    for (let i = 0; i < 20; i++) {
      const got = await tool(runner, 'next_jobs', { limit: 5 });
      assert.equal(got.ok, true, JSON.stringify(got.body));
      const jobs = got.body.jobs as Json[];
      if (jobs.length === 0) break;
      for (const job of jobs) seen.set(String(job.instruction), job);
    }
    const withMap = seen.get(`일해 주세요 ${project.id}`) as Json;
    const without = seen.get(`일해 주세요 ${empty.id}`) as Json;
    assert.ok(withMap && without, '두 대화의 회차를 빌린다');
    assert.deepEqual(withMap.project, {
      id: project.id,
      name: '지도 있는 것',
      kind: 'repo',
      map: '서버는 apps/server, 테스트는 pnpm test',
      stack: ['NestJS'],
      commands: { test: 'pnpm test' },
    });
    assert.equal(without.project, null);
  });

  test('MCP projects · project: read_all 기기는 읽고, write 기기는 못 읽는다', async () => {
    const made = ok(await create({ name: '도구로 볼 것', slug: `tool-${mark}` }), 201);
    ok(
      await api.request('PATCH', `/api/projects/${made.id}`, owner, {
        version: made.version,
        map: '지도 글',
      }),
    );
    const list = await tool(runner, 'projects');
    assert.equal(list.ok, true, JSON.stringify(list.body));
    const head = (list.body.items as Json[]).find((p) => p.id === made.id) as Json;
    assert.deepEqual(
      [head.kind, head.name, head.slug, head.has_map],
      ['repo', '도구로 볼 것', `tool-${mark}`, true],
    );
    const one = await tool(runner, 'project', { id: made.id });
    assert.equal(one.ok, true, JSON.stringify(one.body));
    assert.equal(one.body.map, '지도 글');
    assert.equal((await tool(runner, 'project', { id: randomUUID() })).ok, false);

    const token = writer.authorization?.slice('Bearer '.length) ?? '';
    assert.equal((await tool(token, 'projects')).ok, false);
  });
});

describe('주소 · 저장소 · 배포 (K3a, docs/운영.md 13.2)', () => {
  test('주소를 빼면 이름에서 정하고 겹치면 -2, 영문이 없으면 p-<id 6자>', async () => {
    const name = `Store ${mark}`;
    const first = ok(await create({ name }), 201);
    assert.equal(first.slug, `store-${mark}`);
    const second = ok(await create({ name }), 201);
    assert.equal(second.slug, `store-${mark}-2`);
    const korean = ok(await create({ kind: 'plain', name: '여름 행사' }), 201);
    assert.equal(korean.slug, `p-${String(korean.id).replace(/-/g, '').slice(0, 6)}`);
    const given = await create({ name: '정한 주소', slug: `store-${mark}` });
    assert.equal(given.status, 409, '정해 준 주소가 겹치면 그대로 409');
  });

  test('저장소 프로젝트는 저장소가 있어야 한다 (422 repo_required)', async () => {
    const res = await create({ kind: 'repo', name: '저장소 없음' });
    assert.equal(res.status, 422, res.text);
    assert.equal(res.json().reason, 'repo_required');
  });

  test('Moida 앱 배포는 새로 고르지 못한다 (422 deploy_retired)', async () => {
    const made = ok(await create({ name: '배포' }), 201);
    const res = await api.request('PATCH', `/api/projects/${made.id}`, owner, {
      version: made.version,
      deploy: 'moida_app',
    });
    assert.equal(res.status, 422, res.text);
    assert.equal(res.json().reason, 'deploy_retired');
    const born = await create({ name: '처음부터', deploy: 'moida_app' });
    assert.equal(born.status, 422, born.text);
    ok(
      await api.request('PATCH', `/api/projects/${made.id}`, owner, {
        version: made.version,
        deploy: 'ci',
      }),
    );
  });
});

describe('프로젝트 종류 · 자동화 · 개요 (C, docs/작업장.md 17장)', () => {
  test('일반 프로젝트(plain)는 저장소 없이, 옛 종류(newsletter)는 만들지 못한다', async () => {
    const plain = ok(
      await create({ kind: 'plain', name: '여름 행사', slug: `plain-${mark}` }),
      201,
    );
    assert.equal(plain.kind, 'plain');
    const news = await create({ kind: 'newsletter', name: '소식', slug: `news-${mark}` });
    assert.equal(news.status, 422, news.text);
    assert.equal(news.json().reason, 'project_kind');
  });

  test('자동화: 프로젝트의 스케줄. 개요는 세 칸. 주인만', async () => {
    const made = ok(await create({ kind: 'plain', name: '자동화', slug: `auto-${mark}` }), 201);
    ok(
      await api.request('POST', '/api/schedules', owner, {
        requestId: randomUUID(),
        title: '매주 정리',
        enabled: true,
        mode: 'daily',
        atTime: '09:00',
        weekdays: [1],
        timeZone: 'Asia/Seoul',
        instruction: '이번 주 정리',
        dailyMax: 1,
        projectId: made.id,
      }),
      201,
    );
    const mine = ok(await api.get(`/api/projects/${made.id}/automations`, owner))
      .automations as Json[];
    assert.deepEqual(
      mine.map((a) => [a.source, a.title]),
      [['schedule', '매주 정리']],
    );
    const overview = ok(await api.get(`/api/projects/${made.id}/overview`, owner));
    assert.deepEqual(
      [overview.running, overview.watching, overview.waiting, overview.automations.total],
      [0, 0, 0, 1],
    );
    assert.equal((await api.get(`/api/projects/${made.id}/overview`)).status, 403);
    const writerSees = await api.request(
      'GET',
      `/api/projects/${made.id}/automations`,
      TestUser.visitor,
      undefined,
      writer,
    );
    assert.equal(writerSees.status, 403, writerSees.text);
  });
});

describe('작업공간의 지금 (콘솔 K2a, docs/작업장.md 19.4)', () => {
  test('작업마다 도는 일 · 마지막 소식 · 계획 · 기다리는 승인. 하위 작업은 자기 room_id. 주인만', async () => {
    const db = api.service(Database);
    const made = ok(await create({ kind: 'plain', name: '지금', slug: `now-${mark}` }), 201);
    const other = ok(await create({ kind: 'plain', name: '남의 것', slug: `other-${mark}` }), 201);
    const space = String(
      (
        await db.sql<{ space_id: string }[]>`
        SELECT space_id FROM task.projects WHERE id = ${made.id}`
      )[0]?.space_id,
    );
    const [research, design, quiet] = [randomUUID(), randomUUID(), randomUUID()];
    const chat = randomUUID();
    const otherChat = randomUUID();
    await db.sql`
      INSERT INTO task.chats (id, space_id, title, request_id, pending, project_id, room_id)
      VALUES (${chat}, ${space}, '조사', ${randomUUID()}, '조사해 줘', ${made.id}, ${research}),
             (${otherChat}, ${space}, '다른 곳', ${randomUUID()}, '다른 일', ${other.id}, ${quiet})`;
    const ids = (
      await db.sql<
        { id: string }[]
      >`SELECT platform.uuid_v7()::text AS id FROM generate_series(1, 5)`
    ).map((r) => r.id);
    const [root, sub, done, elsewhere, finished] = ids as [string, string, string, string, string];
    const payload = (extra: Json = {}) => ({ chat: { chatId: chat }, ...extra });
    await db.sql`
      INSERT INTO task.tasks (id, space_id, kind, title, status, payload)
      VALUES (${root}, ${space}, 'general', '경쟁사 조사', 'running',
        ${db.sql.json(payload({ plan: { steps: ['찾기', '정리'], criteria: ['표'], mustNot: [] } }))}),
        (${elsewhere}, ${space}, 'general', '다른 프로젝트', 'running',
        ${db.sql.json({ chat: { chatId: otherChat } })}),
        (${finished}, ${space}, 'general', '끝난 일', 'done', ${db.sql.json(payload())})`;
    await db.sql`
      INSERT INTO task.tasks (id, space_id, kind, title, status, wait_reason, payload, parent_id, depth)
      VALUES (${sub}, ${space}, 'general', '시안', 'waiting', 'approval',
        ${db.sql.json({ room_id: design })}, ${root}, 1),
        (${done}, ${space}, 'general', '찾기', 'done', NULL, ${db.sql.json({})}, ${root}, 1)`;
    await db.sql`
      INSERT INTO task.chat_updates (id, space_id, chat_id, kind, text, task_id)
      VALUES (${randomUUID()}, ${space}, ${chat}, 'progress', '두 곳 읽는 중', ${root}),
             (${randomUUID()}, ${space}, ${chat}, 'final', '답', ${root})`;
    const approval = randomUUID();
    await db.sql`
      INSERT INTO task.approvals (id, space_id, task_id, action, target_kind, target_id, target_version, note)
      VALUES (${approval}, ${space}, ${sub}, 'code.pr.merge', 'code_pull', ${randomUUID()}, 1, '머지할까요')`;

    const rooms = ok(await api.get(`/api/projects/${made.id}/activity`, owner)).rooms as Json[];
    assert.deepEqual(
      rooms.map((r) => r.roomId).sort(),
      [research, design].sort(),
      '남의 프로젝트 · 끝난 일 없음',
    );
    const r = rooms.find((x) => x.roomId === research) as Json;
    assert.deepEqual(
      [r.state, r.taskId, r.title, r.agent, r.now?.text],
      ['working', root, '경쟁사 조사', null, '두 곳 읽는 중'],
    );
    assert.deepEqual(r.plan, { steps: ['찾기', '정리'], subDone: 1, subTotal: 2 });
    assert.deepEqual(r.approvals, []);
    const d = rooms.find((x) => x.roomId === design) as Json;
    assert.deepEqual([d.state, d.taskId], ['waiting', sub]);
    assert.deepEqual(
      (d.approvals as Json[]).map((a) => [a.id, a.action, a.note]),
      [[approval, 'code.pr.merge', '머지할까요']],
    );

    assert.equal((await api.get(`/api/projects/${made.id}/activity`)).status, 403);
    const writerSees = await api.request(
      'GET',
      `/api/projects/${made.id}/activity`,
      TestUser.visitor,
      undefined,
      writer,
    );
    assert.equal(writerSees.status, 403, writerSees.text);
    assert.equal((await api.get(`/api/projects/${randomUUID()}/activity`, owner)).status, 404);
    assert.equal((await api.get('/api/projects/nope/activity', owner)).status, 400);
  });
});
