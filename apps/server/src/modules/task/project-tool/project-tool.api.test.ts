import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { OutboxWorker } from '../../platform';

// 프로젝트 도구 (2026-12-10 맡기면 끝까지 B): 칸 일의 에이전트가 tool_keep으로 남기고, 그 프로젝트의 다음 일에 실린다
// (칸 일은 파일까지, Moda는 이름 · 설명만). 보는 사람별: 방문자 · write 기기 · 칸이 아닌 일의 토큰 · 칸 일의 토큰 · 주인

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writer: Readonly<Record<string, string>>;
let runner: string;
let slot: string;
let maker: Json;
let worker: OutboxWorker;
const mark = randomUUID().slice(0, 8);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.status === 204 ? {} : res.json();
}

async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', {
    name,
    arguments: await DesignPlan.before(api, token, name, args),
  });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as Json;
  return result.isError
    ? { ok: false, text: String(result.content[0]?.text ?? ''), body: {} as Json }
    : { ok: true, text: '', body: (result.structuredContent ?? {}) as Json };
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

/** 이 작업이 올 때까지 빌린다 (다른 시험이 남긴 일은 그대로 둔다) */
async function lease(token: string, pick: (job: Json) => boolean): Promise<Json> {
  for (let i = 0; i < 20; i++) {
    const got = await tool(token, 'next_jobs', { wait_seconds: 0, limit: 10, tools: ['claude'] });
    assert.equal(got.ok, true, got.text);
    const jobs = got.body.jobs as Json[];
    const found = jobs.find(pick);
    if (found) return found;
    if (jobs.length === 0) break;
  }
  throw new Error('일을 빌리지 못했어요');
}

const byTask = (id: string) => (job: Json) => job.task.id === id;

/** Moda가 만들기를 맡기고 칸이 빌린 하위 일 */
async function delegateMake(lead: Json, requestId: string): Promise<Json> {
  const sent = await tool(String(lead.run_token), 'delegate_task', {
    subtasks: [
      {
        request_id: requestId,
        to_agent_id: maker.id,
        title: '가격 모으기',
        instruction: '가격 페이지를 모아 표로',
        kind: 'make',
        done_when: ['표가 나온다'],
      },
    ],
  });
  assert.ok(sent.ok, sent.text);
  const subId = String(sent.body.subtasks[0].task_id);
  return lease(slot, byTask(subId));
}

const KEEP = {
  name: 'scrape-prices',
  summary: '가격 페이지를 모아 CSV로',
  run: 'node main.mjs',
  files: [
    { path: 'main.mjs', text: 'console.log("가격")\n' },
    { path: 'lib/parse.mjs', text: 'export const parse = (s) => s;\n' },
  ],
};

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  worker = api.service(OutboxWorker);
  await api.useSiteUrl(owner);
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'project-tool-writer')}` };
  runner = String(
    ok(
      await api.request('POST', '/api/devices/runner', owner, {
        requestId: randomUUID(),
        name: 'project-tool-runner',
      }),
      201,
    ).token,
  );
  slot = await api.codeRunner('6');
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  maker = ok(
    await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name: `도구 만들기 ${mark}`,
      tool: 'claude',
    }),
    201,
  );
});
after(() => api.close());

describe('프로젝트 도구 (tool_keep · api/projects/:id/tools)', () => {
  test('칸 일이 남기고, 같은 내용이면 판이 늘지 않고, Moda에게는 이름만 · 다음 칸 일에는 파일까지 실린다', async () => {
    const project = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        name: `도구 ${mark}`,
        slug: `tool-${mark}`,
        repoId: randomUUID(),
      }),
      201,
    );
    const message = `가격 모아 줘 ${mark}`;
    ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message,
        projectId: project.id,
      }),
      201,
    );
    const lead = await lease(runner, (job) => job.instruction === message);
    assert.deepEqual(lead.project_tools, [], '처음에는 도구가 없다');
    const leadKeep = await tool(String(lead.run_token), 'tool_keep', KEEP);
    assert.equal(leadKeep.ok, false, '칸이 아닌 일은 남기지 못한다');
    assert.match(leadKeep.text, /칸 일/);

    const first = await delegateMake(lead, 'm1');
    const token = String(first.run_token);
    const kept = await tool(token, 'tool_keep', KEEP);
    assert.ok(kept.ok, kept.text);
    assert.deepEqual(
      [kept.body.name, kept.body.revision, kept.body.changed],
      ['scrape-prices', 1, true],
    );
    const same = await tool(token, 'tool_keep', KEEP);
    assert.deepEqual([same.body.revision, same.body.changed], [1, false], '같은 내용이면 그대로');
    const changed = await tool(token, 'tool_keep', { ...KEEP, run: 'node main.mjs --csv' });
    assert.deepEqual([changed.body.revision, changed.body.changed], [2, true]);
    for (const bad of [
      { ...KEEP, files: [{ path: '../escape.sh', text: 'x' }] },
      { ...KEEP, files: [{ path: '/etc/passwd', text: 'x' }] },
      { ...KEEP, name: 'Bad Name' },
      { ...KEEP, run: 'a\nb' },
    ]) {
      const refused = await tool(token, 'tool_keep', bad);
      assert.equal(refused.ok, false, JSON.stringify(bad));
    }

    const done = await tool(slot, 'submit_result', {
      task_id: first.task.id,
      request_id: randomUUID(),
      status: 'done',
      result: { text: '도구를 남겼어요' },
    });
    assert.ok(done.ok, done.text);
    await drain();
    const back = await lease(runner, byTask(String(lead.task.id)));
    assert.deepEqual(
      back.project_tools,
      [
        {
          name: 'scrape-prices',
          description: KEEP.summary,
          run: 'node main.mjs --csv',
          revision: 2,
          files: null,
        },
      ],
      'Moda에게는 파일 없이',
    );
    const second = await delegateMake(back, 'm2');
    assert.deepEqual(second.project_tools[0].files, {
      'main.mjs': KEEP.files[0]?.text,
      'lib/parse.mjs': KEEP.files[1]?.text,
    });

    // 관리자: 목록 · 하나 · 지우기
    const path = `/api/projects/${project.id}/tools`;
    const list = ok(await api.get(path, owner));
    assert.equal(list.tools.length, 1);
    const listed = list.tools[0];
    assert.deepEqual(
      listed.files.map((f: Json) => f.path),
      ['main.mjs', 'lib/parse.mjs'],
    );
    const detail = ok(await api.get(`${path}/${listed.id}`, owner));
    assert.equal(detail.texts[0].text, KEEP.files[0]?.text);
    const other = randomUUID();
    assert.equal((await api.get(`/api/projects/${other}/tools/${listed.id}`, owner)).status, 404);

    for (const headers of [{}, writer]) {
      const as = TestUser.visitor;
      assert.equal((await api.request('GET', path, as, undefined, headers)).status, 403);
      const del = await api.request('DELETE', `${path}/${listed.id}`, as, { version: 1 }, headers);
      assert.equal(del.status, 403);
    }
    const stale = await api.request('DELETE', `${path}/${listed.id}`, owner, {
      version: listed.version + 5,
    });
    assert.equal(stale.status, 409, stale.text);
    ok(await api.request('DELETE', `${path}/${listed.id}`, owner, { version: listed.version }));
    assert.deepEqual(ok(await api.get(path, owner)).tools, []);
    const again = await tool(String(second.run_token), 'tool_keep', KEEP);
    assert.deepEqual([again.body.revision, again.body.changed], [1, true], '지운 뒤에는 새 도구');
  });
});
