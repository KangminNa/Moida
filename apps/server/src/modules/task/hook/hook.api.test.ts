import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { OutboxWorker } from '../../platform';

// 에이전트 훅 (docs/운영.md D28 · 13.5 P5): 보는 사람별 결과 (방문자 · write 기기 · 주인),
// 일에 실리는 훅(next_jobs의 hooks), 러너가 알리는 저장소 훅(repo_hooks_save), MCP 입구의 before_tool(막기 · 승인 받기)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writer: Readonly<Record<string, string>>;
let runner: string;
let worker: OutboxWorker;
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
    ? { ok: false, text: String(result.content[0]?.text ?? '') }
    : { ok: true, body: (result.structuredContent ?? {}) as Json };
}

async function newProject(slug: string): Promise<Json> {
  return ok(
    await api.request('POST', '/api/projects', owner, {
      requestId: randomUUID(),
      name: `훅 ${slug}`,
      slug,
      repoId: randomUUID(),
    }),
    201,
  );
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

/** 프로젝트의 대화를 열고 그 회차를 빌린다 (지시로 찾는다) */
async function leaseChat(projectId: string, message: string): Promise<Json> {
  ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message, projectId }),
    201,
  );
  return leaseBy((job) => job.instruction === message);
}

async function leaseBy(pick: (job: Json) => boolean): Promise<Json> {
  for (let i = 0; i < 20; i++) {
    const got = await tool(runner, 'next_jobs', { limit: 5 });
    assert.equal(got.ok, true, got.text);
    const jobs = got.body?.jobs as Json[];
    const found = jobs.find(pick);
    if (found) return found;
    if (jobs.length === 0) break;
  }
  throw new Error('일을 빌리지 못했어요');
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  worker = api.service(OutboxWorker);
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'hook-writer')}` };
  runner = await api.connectDevice(owner, 'hook-runner');
  const { devices } = ok(await api.get('/api/devices', owner));
  const device = (devices as Json[]).find((d) => d.name === 'hook-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...new Set([...device.scopes, 'run', 'read_all'])],
      version: device.version,
    }),
  );
});
after(() => api.close());

describe('훅 (/api/hooks · /api/projects/:id/hooks)', () => {
  test('방문자와 write 기기는 보지도 고치지도 못한다 (403)', async () => {
    const project = await newProject(`hook-guard-${mark}`);
    for (const headers of [{}, writer])
      for (const path of ['/api/hooks', `/api/projects/${project.id}/hooks`]) {
        const as = TestUser.visitor;
        assert.equal((await api.request('GET', path, as, undefined, headers)).status, 403, path);
        const put = await api.request('PUT', path, as, { version: 0, hooks: {} }, headers);
        assert.equal(put.status, 403, path);
      }
  });

  test('Moida 전체 훅: 주인이 고치고 읽는다. 본 버전이 다르면 409, 어긋난 선언은 422', async () => {
    const before = ok(await api.get('/api/hooks', owner));
    const saved = ok(
      await api.request('PUT', '/api/hooks', owner, {
        version: before.version,
        hooks: { on_start: { note: `모두 지킬 것 ${mark}` }, before_finish: ['echo moida'] },
      }),
    );
    assert.equal(saved.source, 'moida');
    assert.equal(saved.project_id, null);
    const read = ok(await api.get('/api/hooks', owner));
    assert.equal(read.version, saved.version);
    assert.deepEqual(read.hooks, {
      on_start: { note: `모두 지킬 것 ${mark}`, run: [] },
      before_tool: [],
      after_change: [],
      before_finish: ['echo moida'],
    });

    const stale = await api.request('PUT', '/api/hooks', owner, {
      version: before.version,
      hooks: {},
    });
    assert.equal(stale.status, 409, stale.text);
    for (const hooks of [{ on_finish: ['x'] }, { after_change: ['a\nb'] }]) {
      const bad = await api.request('PUT', '/api/hooks', owner, { version: read.version, hooks });
      assert.equal(bad.status, 422, bad.text);
    }
  });

  test('프로젝트 훅은 그 프로젝트의 일에 실리고, 저장소 훅은 그 일의 러너가 알린다', async () => {
    const project = await newProject(`hook-job-${mark}`);
    const other = await newProject(`hook-other-${mark}`);
    ok(
      await api.request('PATCH', `/api/projects/${project.id}`, owner, {
        version: project.version,
        commands: { setup: 'pnpm install', test: 'pnpm test' },
      }),
    );
    ok(
      await api.request('PUT', `/api/projects/${project.id}/hooks`, owner, {
        version: 0,
        hooks: { on_start: { run: ['make db'] }, after_change: ['pnpm format'] },
      }),
    );

    const job = await leaseChat(project.id, `훅 일 ${mark}`);
    const hooks = job.hooks as Json;
    assert.deepEqual(hooks.on_start, [{ source: 'project', line: 'make db' }]);
    assert.deepEqual(hooks.after_change, [{ source: 'project', line: 'pnpm format' }]);
    assert.ok(
      (hooks.before_finish as Json[]).some((l) => l.source === 'moida' && l.line === 'echo moida'),
      'Moida 전체 훅이 먼저 붙는다',
    );
    const token = String(job.run_token);

    const wrong = await tool(token, 'repo_hooks_save', { project_id: other.id, hooks: {} });
    assert.equal(wrong.ok, false, '그 작업의 프로젝트에만');
    const badShape = await tool(token, 'repo_hooks_save', {
      project_id: project.id,
      hooks: { on_finish: ['x'] },
    });
    assert.equal(badShape.ok, false);
    const saved = await tool(token, 'repo_hooks_save', {
      project_id: project.id,
      hooks: { before_finish: ['pnpm e2e'] },
    });
    assert.equal(saved.ok, true, saved.text);
    assert.equal(saved.body?.source, 'repo');

    const panel = ok(await api.get(`/api/projects/${project.id}/hooks`, owner));
    assert.equal(panel.moida?.hooks.before_finish[0], 'echo moida');
    assert.deepEqual(panel.project?.hooks.on_start.run, ['make db']);
    assert.deepEqual(panel.repo?.hooks.before_finish, ['pnpm e2e']);
    assert.deepEqual(panel.from_commands, {
      on_start: ['pnpm install'],
      before_finish: ['pnpm test'],
    });
    assert.equal(
      (await api.get(`/api/projects/${randomUUID()}/hooks`, owner)).status,
      404,
      '없는 프로젝트',
    );

    // 저장소 훅은 러너가 직접 읽어 돌리므로 다음 일의 hooks에는 싣지 않는다
    const next = await leaseChat(project.id, `훅 다음 일 ${mark}`);
    assert.equal(
      (next.hooks.before_finish as Json[]).some((l) => l.source === 'repo'),
      false,
    );
  });

  test('저장소 훅에서 규칙을 빼면 관리자가 뺄 때까지 그대로 막는다 (2026-12-25)', async () => {
    const project = await newProject(`hook-held-${mark}`);
    const job = await leaseChat(project.id, `훅 빼기 ${mark}`);
    const token = String(job.run_token);
    const report = (hooks: Json) =>
      tool(token, 'repo_hooks_save', { project_id: project.id, hooks });
    const rule = { tool: 'projects', action: 'block', reason: '목록은 읽지 않는다' };
    const path = `/api/projects/${project.id}/hooks`;
    const notices = async () =>
      (ok(await api.get('/api/notifications', owner)).notifications as Json[]).filter((n) =>
        String(n.link).startsWith(`/admin/projects/${project.id}`),
      );

    assert.equal((await report({ before_tool: [rule] })).ok, true, '더하기는 바로');
    assert.equal((await tool(token, 'projects')).ok, false);
    assert.equal((await notices()).length, 0);

    // 일하는 AI가 스스로 빈 훅을 알려도 규칙은 남는다. 명령은 파일 그대로 바뀐다
    const cleared = await report({ before_finish: ['pnpm e2e'] });
    assert.deepEqual(cleared.body?.held, [rule]);
    assert.equal((await tool(token, 'projects')).ok, false, '여전히 막는다');
    assert.equal((await report({ before_finish: ['pnpm e2e'] })).ok, true);
    assert.equal((await notices()).length, 1, '거듭 알려도 알림은 하나');

    const panel = ok(await api.get(path, owner));
    assert.deepEqual(panel.repo.held, [rule]);
    assert.deepEqual(panel.repo.hooks.before_tool, []);
    assert.deepEqual(panel.repo.hooks.before_finish, ['pnpm e2e']);

    const { version } = panel.repo;
    const release = (as: TestUser, v: number) =>
      api.request('POST', `${path}/release`, as, { version: v });
    assert.equal((await release(TestUser.visitor, version)).status, 403);
    assert.equal((await release(owner, version + 1)).status, 409);
    assert.deepEqual(ok(await release(owner, version)).held, []);
    assert.equal((await tool(token, 'projects')).ok, true, '이제 지나간다');
    assert.equal((await release(owner, version + 1)).status, 422, '뺄 것이 없다');
  });

  test('before_tool: 막기는 거절하고 기록하며, 승인 받기는 승인 뒤 같은 호출만 지나간다', async () => {
    const project = await newProject(`hook-gate-${mark}`);
    ok(
      await api.request('PUT', `/api/projects/${project.id}/hooks`, owner, {
        version: 0,
        hooks: {
          before_tool: [
            { tool: 'project', action: 'block', reason: '프로젝트는 읽지 않는다' },
            { tool: 'projects', action: 'ask', reason: '목록은 물어보고' },
          ],
        },
      }),
    );
    const job = await leaseChat(project.id, `훅 막기 ${mark}`);
    const token = String(job.run_token);

    const blocked = await tool(token, 'project', { id: project.id });
    assert.equal(blocked.ok, false);
    assert.match(String(blocked.text), /막은 도구/);
    const elsewhere = await leaseChat((await newProject(`hook-free-${mark}`)).id, `훅 밖 ${mark}`);
    const free = await tool(String(elsewhere.run_token), 'project', { id: project.id });
    assert.equal(free.ok, true, '다른 프로젝트의 일은 그 규칙을 받지 않는다');

    const asked = await tool(token, 'projects');
    assert.equal(asked.ok, false);
    assert.match(String(asked.text), /승인을 올렸으니/);
    const task = ok(await api.get(`/api/tasks/${job.task.id}`, owner));
    assert.equal(task.status, 'waiting');
    const { approvals } = ok(await api.get('/api/approvals?status=pending', owner));
    const approval = (approvals as Json[]).find(
      (a) => a.action === 'task.hook.tool' && a.taskId === job.task.id,
    ) as Json;
    assert.ok(approval, '승인이 바로 보인다 (결과 카드로 미루지 않는다)');

    const panel = ok(await api.get(`/api/projects/${project.id}/hooks`, owner));
    assert.deepEqual((panel.blocks as Json[]).map((b) => [b.tool, b.action, b.source]).sort(), [
      ['project', 'block', 'project'],
      ['projects', 'ask', 'project'],
    ]);

    ok(
      await api.request('POST', `/api/approvals/${approval.id}/decide`, owner, {
        version: approval.version,
        decision: 'approve',
      }),
    );
    assert.equal(ok(await api.get(`/api/tasks/${job.task.id}`, owner)).status, 'queued');
    const again = await leaseBy((j) => j.task?.id === job.task.id);
    const retried = await tool(String(again.run_token), 'projects');
    assert.equal(retried.ok, true, '승인받은 같은 호출');
    const still = await tool(String(again.run_token), 'project', { id: project.id });
    assert.equal(still.ok, false, '막기는 그대로');
  });

  test('에이전트는 propose_setting(hooks)으로 제안하고, 승인 뒤에 보낸 지점만 바뀐다', async () => {
    const project = await newProject(`hook-propose-${mark}`);
    ok(
      await api.request('PUT', `/api/projects/${project.id}/hooks`, owner, {
        version: 0,
        hooks: { after_change: ['pnpm format'] },
      }),
    );
    // 대화의 일에서 올린 제안은 결과 카드로 가므로, 대표에게 바로 맡긴 일로 제안한다
    const leadId = String(ok(await api.get('/api/agents/lead', owner)).lead.id);
    const instruction = `훅 제안 ${mark}`;
    ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId: leadId,
        instruction,
      }),
      201,
    );
    const job = await leaseBy((j) => j.instruction === instruction);
    const token = String(job.run_token);
    const listed = await tool(token, 'get_settings', { kind: 'hook_sets' });
    assert.equal(listed.ok, true, listed.text);
    assert.ok(
      ((listed.body?.items ?? []) as Json[]).some((i) => i.target_name === project.id),
      '프로젝트마다 지금 선언이 보인다',
    );
    const asked = await tool(token, 'propose_setting', {
      request_id: randomUUID(),
      setting: 'hooks',
      op: 'edit',
      target_name: project.id,
      fields: { before_finish: ['pnpm test'] },
      note: '끝내기 전에 테스트',
    });
    assert.equal(asked.ok, true, asked.text);
    const before = ok(await api.get(`/api/projects/${project.id}/hooks`, owner));
    assert.deepEqual(before.project.hooks.before_finish, [], '승인 전에는 그대로');

    const approval = ok(await api.get(`/api/approvals/${asked.body?.approval_id}`, owner));
    ok(
      await api.request('POST', `/api/approvals/${approval.id}/decide`, owner, {
        version: approval.version,
        decision: 'approve',
      }),
    );
    await drain();
    const after = ok(await api.get(`/api/projects/${project.id}/hooks`, owner));
    assert.deepEqual(after.project.hooks.before_finish, ['pnpm test']);
    assert.deepEqual(
      after.project.hooks.after_change,
      ['pnpm format'],
      '보내지 않은 지점은 그대로',
    );
  });

  test('훅을 조이기만 하는 제안은 Moda가 바로 승인하고, 푸는 제안은 사람에게 간다', async () => {
    const project = await newProject(`hook-tighten-${mark}`);
    // 앞 테스트가 승인 뒤 대기열로 돌려놓은 대표의 일을 끝낸다 (대표가 일을 더 받지 못하면 빌리지 못한다)
    for (const job of ((await tool(runner, 'next_jobs', { limit: 5 })).body?.jobs ?? []) as Json[])
      await tool(runner, 'submit_result', {
        task_id: job.task?.id,
        request_id: randomUUID(),
        status: 'done',
        result: { text: '끝' },
      });
    const leadId = String(ok(await api.get('/api/agents/lead', owner)).lead.id);
    const instruction = `훅 조이기 ${mark}`;
    ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId: leadId,
        instruction,
      }),
      201,
    );
    const token = String((await leaseBy((j) => j.instruction === instruction)).run_token);
    const rule = { tool: 'repo_create', action: 'ask', reason: '저장소는 물어본다' };
    const tight = await tool(token, 'propose_setting', {
      request_id: randomUUID(),
      setting: 'hooks',
      op: 'edit',
      target_name: project.id,
      fields: { before_tool: [rule] },
    });
    assert.equal(tight.ok, true, tight.text);
    await drain();
    const moda = ok(await api.get(`/api/approvals/${tight.body?.approval_id}`, owner));
    assert.equal(moda.status, 'approved');
    assert.equal(moda.agentDecided, true, 'Moda의 이름으로');
    await drain();
    const after = ok(await api.get(`/api/projects/${project.id}/hooks`, owner));
    assert.deepEqual(after.project.hooks.before_tool, [rule]);

    // 설정 바꾸기 승인으로 그 일은 끝났다: 새 일로 푸는 제안을 올린다
    ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId: leadId,
        instruction: `${instruction} 풀기`,
      }),
      201,
    );
    const again = await leaseBy((j) => j.instruction === `${instruction} 풀기`);
    const loose = await tool(String(again.run_token), 'propose_setting', {
      request_id: randomUUID(),
      setting: 'hooks',
      op: 'edit',
      target_name: project.id,
      fields: { before_tool: [] },
    });
    assert.equal(loose.ok, true, loose.text);
    await drain();
    const human = ok(await api.get(`/api/approvals/${loose.body?.approval_id}`, owner));
    assert.equal(human.status, 'pending', '규칙을 빼는 것은 사람이 정한다');
  });

  test('Moida 전체 훅을 비운다 (다른 테스트의 일에 남지 않게)', async () => {
    const now = ok(await api.get('/api/hooks', owner));
    ok(await api.request('PUT', '/api/hooks', owner, { version: now.version, hooks: {} }));
    assert.deepEqual(ok(await api.get('/api/hooks', owner)).hooks.before_finish, []);
  });
});
