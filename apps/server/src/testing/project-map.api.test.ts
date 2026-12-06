import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { ServerRunnerPolicy } from '../modules/account';
import { Database, OutboxWorker } from '../modules/platform';
import { ApiClient, type ApiResult, TestUser } from './api-client';

// 프로젝트 지도 만들기 · 저장소 선언으로 환경 맞추기 (docs/운영.md 13.2 P2 · D22 · D24).
// 관리자가 맡기면(POST api/projects/:id/map) code-github가 설계 에이전트의 코드 작업을 열고, 칸 러너가 빌린 일의 작업 토큰만
// project_map_save를 부른다: 그 작업의 프로젝트에만, 관리자가 손으로 고친 지도는 덮지 않고 승인 대기 제안으로 (원칙 3).
// 보는 사람별: 방문자 · write 기기 · 칸 러너의 기기 토큰 · 다른 작업의 토큰 · 그 작업의 토큰 · 주인

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;
const BASE = '/api/p/code-github';
const TOKEN = 'github_test_only_0123456789';

let api: ApiClient;
let owner: TestUser;
let writer: Readonly<Record<string, string>>;
let slot: string;
let forge: { url: string; start(): Promise<string>; stop(): Promise<void> };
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
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as Json;
  return result.isError
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') as Json }
    : { ok: true, body: (result.structuredContent ?? {}) as Json };
}
const project = async (id: string) => ok(await api.get(`/api/projects/${id}`, owner));
const edit = async (id: string, changes: Json) =>
  ok(
    await api.request('PATCH', `/api/projects/${id}`, owner, {
      version: (await project(id)).version,
      ...changes,
    }),
  );

/** 저장소와 그 저장소의 프로젝트 */
async function repoProject(name: string): Promise<{ repo: Json; made: Json }> {
  const repo = ok(
    await api.request('POST', `${BASE}/repos`, owner, {
      name: `${name}-${mark}`,
      url: `https://github.com/me/${name}-${mark}`,
      base: 'main',
    }),
  );
  const made = ok(
    await api.request('POST', '/api/projects', owner, {
      requestId: randomUUID(),
      name: `지도 ${name}`,
      slug: `${name}-${mark}`,
      repoId: repo.id,
    }),
    201,
  );
  return { repo, made };
}

/** 지도 만들기를 맡기고 칸 러너가 그 일을 빌린다 */
async function mapJob(made: Json, requestId = randomUUID()): Promise<Json> {
  const asked = await api.request('POST', `/api/projects/${made.id}/map`, owner, { requestId });
  assert.ok([200, 201].includes(asked.status), asked.text);
  await drain();
  for (let round = 0; round < 20; round++) {
    const next = await tool(slot, 'next_jobs', { wait_seconds: 0, limit: 10, tools: ['claude'] });
    const jobs = next.body.jobs as Json[];
    const job = jobs.find((j) => j.project?.id === made.id);
    if (job) return job;
    if (jobs.length === 0) break;
  }
  const rows = await api.service(Database).sql`
    SELECT t.status, t.kind, t.title, a.preset, a.status AS agent_status, a.tool, t.wait_reason
    FROM task.tasks t LEFT JOIN task.agents a ON a.id = t.agent_id
    ORDER BY t.created_at DESC LIMIT 4`;
  throw new Error(`지도 만들기 일을 빌리지 못했어요: ${JSON.stringify(rows)}`);
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'map-writer')}` };
  const secret = api.service(ServerRunnerPolicy).codeSecret();
  slot = String(
    ok(await api.request('POST', '/api/devices/code-runner', owner, { secret, slot: '6' })).token,
  );
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  const entry = resolve(process.cwd(), '../../plugins/code-github/server/fake-forge');
  const loaded = require(entry) as { FakeForge: new (token: string) => typeof forge };
  forge = new loaded.FakeForge(TOKEN);
  await forge.start();
  ok(await api.request('POST', '/api/plugins/code-github/enable', owner));
  ok(
    await api.request('PUT', '/api/plugins/code-github/settings', owner, {
      values: { apiUrl: forge.url },
    }),
  );
  // 역할 에이전트(설계 에이전트)는 대표를 만들 때 함께 생긴다
  ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '대표를 만드는 첫 대화',
    }),
    201,
  );
  // 다른 테스트 파일이 설계 에이전트를 멈춰 두었어도 일을 빌릴 수 있게
  await api.service(Database).sql`
    UPDATE task.agents SET status = 'active' WHERE preset = 'architect' AND deleted_at IS NULL`;
  // 다른 테스트 파일이 남긴 열린 일이 칸의 자리 · 저장소를 쥐고 있지 않게
  await api.service(Database).sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
});
after(async () => {
  await forge.stop();
  await api.close();
});

describe('프로젝트 지도 만들기 (P2)', () => {
  test('방문자 · write 기기는 맡기지 못하고, 저장소가 없는 프로젝트는 422', async () => {
    const { made } = await repoProject('guard');
    for (const headers of [{}, writer]) {
      const res = await api.request(
        'POST',
        `/api/projects/${made.id}/map`,
        TestUser.visitor,
        { requestId: randomUUID() },
        headers,
      );
      assert.equal(res.status, 403, res.text);
    }
    const bare = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        kind: 'plain',
        name: '저장소 없음',
        slug: `bare-${mark}`,
      }),
      201,
    );
    const res = await api.request('POST', `/api/projects/${bare.id}/map`, owner, {
      requestId: randomUUID(),
    });
    assert.equal(res.status, 422, res.text);
    assert.equal(
      (await api.request('POST', `/api/projects/${made.id}/map`, owner, {})).status,
      400,
    );
  });

  test('맡기면 설계 에이전트의 코드 작업이 열린다: AGENTS.md만, 지도 표시, 일에 프로젝트가 실린다', async () => {
    const { repo, made } = await repoProject('open');
    const requestId = randomUUID();
    const job = await mapJob(made, requestId);
    const code = job.task.payload.code as Json;
    assert.equal(code.map, true);
    assert.deepEqual(code.paths, ['AGENTS.md']);
    assert.equal(code.repo.id, repo.id);
    assert.equal(job.task.kind, 'code');
    assert.match(String(job.task.title), /프로젝트 지도 만들기/);
    assert.deepEqual(
      [job.project.id, job.project.map, job.project.stack],
      [made.id, '', []],
      '지도가 비어도 코드 작업은 그 저장소의 프로젝트를 받는다',
    );
    const agents = ok(await api.get('/api/agents', owner)).agents as Json[];
    const architect = agents.find((a) => a.preset === 'architect') as Json;
    assert.equal(job.agent.id, architect.id);

    // 같은 requestId로 다시 맡겨도 일은 하나
    const again = await api.request('POST', `/api/projects/${made.id}/map`, owner, { requestId });
    assert.ok([200, 201].includes(again.status), again.text);
    await drain();
    const tasks = ok(await api.get('/api/tasks', owner)).tasks as Json[];
    assert.equal(tasks.filter((t) => String(t.title).includes(`지도 open`)).length, 1);
    assert.equal(await api.unprocessed('task.project.map_requested'), 0);
  });

  test('project_map_save: 그 작업의 프로젝트에만, 러너가 읽은 값은 빈 칸만, 에이전트의 저장은 에이전트 표시로', async () => {
    const { made } = await repoProject('save');
    const other = await repoProject('other');
    const job = await mapJob(made);
    const token = String(job.run_token);

    // 칸 러너의 기기 토큰 · write 기기 · 다른 프로젝트
    const save = { project_id: made.id, map: '# 지도\napps/web 화면' };
    assert.equal((await tool(slot, 'project_map_save', save)).ok, false, '작업 토큰만');
    const writerToken = writer.authorization?.slice('Bearer '.length) ?? '';
    assert.equal((await tool(writerToken, 'project_map_save', save)).ok, false);
    const wrong = await tool(token, 'project_map_save', { ...save, project_id: other.made.id });
    assert.equal(wrong.ok, false, JSON.stringify(wrong.body));
    assert.equal((await project(other.made.id)).map, '');

    // 러너가 선언에서 읽은 값: 빈 칸을 채우고 호스트를 적는다. 누가 정했는지는 그대로
    const detected = await tool(token, 'project_map_save', {
      project_id: made.id,
      detected: true,
      stack: ['node 22', 'pnpm'],
      commands: { setup: 'pnpm install --frozen-lockfile', test: 'pnpm run test' },
      hosts: ['registry.npmjs.org', 'pypi.org'],
      hosts_blocked: ['pypi.org'],
    });
    assert.equal(detected.ok, true, JSON.stringify(detected.body));
    assert.equal(detected.body.saved, true);
    let now = await project(made.id);
    assert.deepEqual(now.stack, ['node 22', 'pnpm']);
    assert.deepEqual(now.commands, {
      setup: 'pnpm install --frozen-lockfile',
      test: 'pnpm run test',
    });
    assert.deepEqual(
      [now.hosts, now.hostsBlocked],
      [['registry.npmjs.org', 'pypi.org'], ['pypi.org']],
    );
    assert.equal(now.mapBy, null);

    // 에이전트의 저장
    const saved = await tool(token, 'project_map_save', {
      ...save,
      stack: ['node 22', 'pnpm', 'next'],
      commands: { test: 'pnpm test' },
    });
    assert.equal(saved.ok, true, JSON.stringify(saved.body));
    assert.deepEqual([saved.body.saved, saved.body.proposed_approval_id], [true, null]);
    now = await project(made.id);
    assert.deepEqual(
      [now.map, now.stack, now.commands, now.mapBy],
      ['# 지도\napps/web 화면', ['node 22', 'pnpm', 'next'], { test: 'pnpm test' }, 'agent'],
    );
    assert.deepEqual(now.hosts, ['registry.npmjs.org', 'pypi.org'], '호스트는 그대로');

    // 다시 읽은 값은 채운 칸을 덮지 않는다
    const reread = await tool(token, 'project_map_save', {
      project_id: made.id,
      detected: true,
      stack: ['go'],
      commands: { test: 'go test ./...', lint: 'go vet ./...' },
      hosts: ['proxy.golang.org'],
    });
    assert.equal(reread.ok, true, JSON.stringify(reread.body));
    now = await project(made.id);
    assert.deepEqual(now.stack, ['node 22', 'pnpm', 'next']);
    assert.deepEqual(now.commands, { test: 'pnpm test', lint: 'go vet ./...' });
    assert.deepEqual([now.hosts, now.hostsBlocked], [['proxy.golang.org'], []]);

    // 호스트 이름이 아닌 값은 버린다
    await tool(token, 'project_map_save', {
      project_id: made.id,
      detected: true,
      hosts: ['http://evil/path', 'Proxy.Golang.org'],
    });
    assert.deepEqual((await project(made.id)).hosts, ['proxy.golang.org']);

    // 모양이 틀린 값
    for (const bad of [
      { project_id: 'x' },
      { project_id: made.id, commands: { test: 'a\nb' } },
      { project_id: made.id, map: 'x'.repeat(20001) },
    ])
      assert.equal((await tool(token, 'project_map_save', bad)).ok, false, JSON.stringify(bad));
  });

  test('관리자가 손으로 고친 지도는 덮지 않고 승인 대기 제안으로, 승인하면 반영된다 (원칙 3)', async () => {
    // 다른 테스트 파일이 남긴 처리 못 한 승인 이벤트는 세지 않는다
    const stuck = await api.unprocessed('task.approval.granted');
    const { made } = await repoProject('held');
    const mine = await edit(made.id, { map: '내가 쓴 지도', commands: { test: 'make test' } });
    assert.equal(mine.mapBy, 'owner');
    const job = await mapJob(made);
    const token = String(job.run_token);
    assert.equal(job.project.map, '내가 쓴 지도');

    // 같은 값이면 덮는 것이 없어 그대로 통과한다
    const same = await tool(token, 'project_map_save', {
      project_id: made.id,
      map: '내가 쓴 지도',
    });
    assert.equal(same.body.saved, true, JSON.stringify(same.body));

    const args = {
      project_id: made.id,
      map: '에이전트가 쓴 지도',
      stack: ['go 1.23'],
      commands: { test: 'go test ./...' },
    };
    const held = await tool(token, 'project_map_save', args);
    assert.equal(held.ok, true, JSON.stringify(held.body));
    assert.equal(held.body.saved, false);
    const approvalId = String(held.body.proposed_approval_id);
    let now = await project(made.id);
    assert.deepEqual(
      [now.map, now.commands, now.mapBy],
      ['내가 쓴 지도', { test: 'make test' }, 'owner'],
      '덮지 않는다',
    );
    const again = await tool(token, 'project_map_save', args);
    assert.equal(again.body.proposed_approval_id, approvalId, '작업마다 제안은 하나');

    // 막힌 동안에도 러너가 읽은 호스트는 적는다 (덮는 칸이 아니다)
    const detected = await tool(token, 'project_map_save', {
      project_id: made.id,
      detected: true,
      stack: ['go 1.23'],
      commands: { test: 'go test ./...', build: 'go build ./...' },
      hosts: ['proxy.golang.org'],
    });
    assert.equal(detected.body.saved, true, JSON.stringify(detected.body));
    now = await project(made.id);
    assert.deepEqual(now.commands, { test: 'make test', build: 'go build ./...' });
    assert.equal(now.mapBy, 'owner');

    // 승인 화면: 설정 바꾸기 제안으로 보이고, 방문자 · write 기기는 정하지 못한다
    const pending = ok(await api.get(`/api/approvals/${approvalId}`, owner));
    assert.deepEqual(
      [pending.action, pending.target.kind, pending.target.id, pending.status],
      ['task.setting.change', 'project', made.id, 'pending'],
    );
    const decide = { version: pending.version, decision: 'approve' };
    for (const headers of [{}, writer]) {
      const res = await api.request(
        'POST',
        `/api/approvals/${approvalId}/decide`,
        TestUser.visitor,
        decide,
        headers,
      );
      assert.equal(res.status, 403, res.text);
    }
    // 그사이 프로젝트가 바뀌었으면(러너가 읽은 값) 낡은 제안은 적용에 실패하고 지도는 그대로다
    ok(await api.request('POST', `/api/approvals/${approvalId}/decide`, owner, decide));
    await drain();
    now = await project(made.id);
    assert.equal(now.map, '내가 쓴 지도', '본 버전이 다르면 덮지 않는다');

    // 지금 버전으로 다시 올린 제안을 승인하면 반영된다
    // 같은 저장소 · 같은 경로의 코드 작업은 한 번에 하나라 앞의 일을 먼저 끝낸다
    const first = ok(await api.get(`/api/tasks/${job.task.id}`, owner));
    ok(
      await api.request('POST', `/api/tasks/${job.task.id}/cancel`, owner, {
        version: first.task?.version ?? first.version,
      }),
    );
    const next = await mapJob(made);
    const fresh = await tool(String(next.run_token), 'project_map_save', args);
    assert.equal(fresh.body.saved, false, JSON.stringify(fresh.body));
    const freshId = String(fresh.body.proposed_approval_id);
    assert.notEqual(freshId, approvalId);
    const open = ok(await api.get(`/api/approvals/${freshId}`, owner));
    ok(
      await api.request('POST', `/api/approvals/${freshId}/decide`, owner, {
        version: open.version,
        decision: 'approve',
      }),
    );
    await drain();
    now = await project(made.id);
    assert.deepEqual(
      [now.map, now.stack, now.commands.test, now.mapBy],
      ['에이전트가 쓴 지도', ['go 1.23'], 'go test ./...', 'agent'],
    );
    assert.equal(await api.unprocessed('task.approval.granted'), stuck);

    // 관리자가 다시 손으로 고치면 다시 관리자의 것
    assert.equal((await edit(made.id, { stack: ['go 1.24'] })).mapBy, 'owner');
    assert.equal((await edit(made.id, { description: '설명만' })).mapBy, 'owner');
  });

  test('get_settings project_maps · propose_setting project: 대표가 지도 바꾸기를 제안한다', async () => {
    const { made } = await repoProject('propose');
    await edit(made.id, { map: '처음 지도' });
    // 기기 연결(OAuth)은 사이트 주소가 있어야 한다
    const space = ok(await api.get('/api/space'));
    ok(
      await api.request('PUT', '/api/space', owner, {
        name: space.name || '돌무더기',
        siteUrl: api.baseUrl,
        version: space.version,
      }),
    );
    const runner = await api.connectDevice(owner, `map-runner-${mark}`);
    const { devices } = ok(await api.get('/api/devices', owner));
    const device = (devices as Json[]).find((d) => d.name === `map-runner-${mark}`) as Json;
    ok(
      await api.request('PATCH', `/api/devices/${device.id}`, owner, {
        scopes: [...device.scopes, 'run'],
        version: device.version,
      }),
    );
    const boss = ok(await api.get('/api/agents/lead', owner)).lead as Json;
    const asked = ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId: boss.id,
        instruction: '지도를 고쳐 주세요',
      }),
      201,
    );
    let token = '';
    for (let round = 0; round < 50 && !token; round++) {
      const next = await tool(runner, 'next_jobs');
      const jobs = next.body.jobs as Json[];
      const job = jobs.find((j) => j.task.id === asked.id);
      if (job) token = String(job.run_token);
      if (jobs.length === 0) break;
    }
    assert.ok(token, '대표의 회차를 빌린다');
    const list = await tool(token, 'get_settings', { kind: 'project_maps' });
    assert.equal(list.ok, true, JSON.stringify(list.body));
    const line = (list.body.items as Json[]).find((p) => p.id === made.id) as Json;
    assert.deepEqual([line.map, line.map_by], ['처음 지도', 'owner']);
    const proposed = await tool(token, 'propose_setting', {
      request_id: randomUUID(),
      setting: 'project',
      op: 'edit',
      target_id: made.id,
      version: line.version,
      fields: { map: '제안한 지도' },
    });
    assert.equal(proposed.ok, true, JSON.stringify(proposed.body));
    assert.equal((await project(made.id)).map, '처음 지도');
    const pending = ok(await api.get(`/api/approvals/${proposed.body.approval_id}`, owner));
    ok(
      await api.request('POST', `/api/approvals/${pending.id}/decide`, owner, {
        version: pending.version,
        decision: 'approve',
      }),
    );
    await drain();
    const now = await project(made.id);
    assert.deepEqual([now.map, now.mapBy], ['제안한 지도', 'agent']);
  });
});
