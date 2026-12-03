import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { OutboxWorker } from '../modules/platform';
import { ApiClient, TestUser } from './api-client';

// 대화 옆 칸 화면 · 탭의 주인 (browser-tabs 0.23, 2026-11-30, 2026-12-03 탭 주인 하나).
// 러너가 browser_job_live로 그 일의 탭을 알리고, 관리자는 screen/live로 보고 screen/owner로 내가 하기 · 돌려주기를 누른다.
// 탭을 조작해 쥐는 것(screen/control)은 브라우저가 있어야 해 server/live.test.ts · screen.test.ts가 본다.
// 보는 사람별: 방문자 · write 기기(403), 그 일을 쥐지 않은 러너(거절), 쥔 러너, 관리자.

type Json = Record<string, unknown>;
const BASE = '/api/p/browser-tabs';
const SITE = {
  name: '옆 칸 시험',
  startUrl: 'https://live.example/write',
  origins: ['https://live.example'],
};

let api: ApiClient;
let owner: TestUser;
let writer: Readonly<Record<string, string>>;
let runner: string;
let other: string;
let agentId: string;

const ok = (res: { status: number; text: string; json(): unknown }, status = 200): Json => {
  assert.equal(res.status, status, res.text);
  return res.json() as Json;
};

async function tool(
  token: string,
  name: string,
  args: Json = {},
): Promise<{ ok: boolean; body: Json }> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as {
    isError?: boolean;
    content: { text: string }[];
    structuredContent?: Json;
  };
  return result.isError
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') }
    : { ok: true, body: result.structuredContent ?? {} };
}

async function newRunner(name: string): Promise<string> {
  const made = await api.request('POST', '/api/devices/runner', owner, {
    requestId: randomUUID(),
    name,
  });
  return String(ok(made, 201).token);
}

/** 사이트에 일을 맡기고 러너가 빌린다 */
async function siteTask(): Promise<string> {
  const site = ok(await api.request('POST', `${BASE}/sites`, owner, SITE));
  const mark = randomUUID().slice(0, 8);
  ok(
    await api.request('POST', `${BASE}/sites/${site.id}/tasks`, owner, {
      requestId: randomUUID(),
      instruction: `옆 칸 ${mark}`,
      agentId,
    }),
  );
  const worker = api.service(OutboxWorker);
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
  for (let round = 0; round < 20; round++) {
    const next = await tool(runner, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
      own_logins: ['claude'],
      browser: true,
    });
    const job = (next.body.jobs as Json[]).find((j) =>
      String((j.task as Json).title).includes(mark),
    );
    if (job) return String((job.task as Json).id);
  }
  throw new Error('빌린 일이 없다');
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'live-writer')}` };
  runner = await newRunner('옆 칸 러너');
  other = await newRunner('옆 칸 다른 러너');
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  ok(await api.request('POST', '/api/plugins/browser-tabs/enable', owner));
  const made = await api.request('POST', '/api/agents', owner, {
    requestId: randomUUID(),
    name: '옆 칸 담당',
    tool: 'claude',
    approvalActions: ['browser.site.publish'],
  });
  agentId = String(ok(made, 201).id);
});
after(async () => {
  await api.request('POST', '/api/plugins/browser-tabs/disable', owner);
  await api.close();
});

describe('대화 옆 칸 화면 · 탭의 주인 (2026-12-03)', () => {
  test('방문자 · write 기기는 도는 일 보기 · 주인 바꾸기를 못 한다 (403)', async () => {
    for (const headers of [{}, writer]) {
      const list = await api.request(
        'GET',
        `${BASE}/screen/live`,
        TestUser.visitor,
        undefined,
        headers,
      );
      assert.equal(list.status, 403, list.text);
      const own = await api.request(
        'POST',
        `${BASE}/screen/owner`,
        TestUser.visitor,
        { taskId: randomUUID(), owner: 'me' },
        headers,
      );
      assert.equal(own.status, 403, own.text);
    }
  });

  test('러너가 알린 일의 탭을 관리자가 보고, 그 일을 쥐지 않은 러너는 알리지 못한다', async () => {
    const taskId = await siteTask();
    const refused = await tool(other, 'browser_job_live', {
      task_id: taskId,
      tab_id: 'A'.repeat(32),
    });
    assert.equal(refused.ok, false, '임대를 쥐지 않은 러너');
    const moved = await tool(runner, 'browser_job_live', {
      task_id: taskId,
      tab_id: 'B'.repeat(32),
      page_url: 'https://live.example/write',
    });
    assert.equal(moved.ok, true, JSON.stringify(moved.body));
    assert.equal(moved.body.held, false);
    let live = ok(await api.get(`${BASE}/screen/live`, owner));
    let job = (live.jobs as Json[]).find((j) => j.taskId === taskId);
    assert.deepEqual(
      [job?.tabId, job?.url, job?.owner, job?.waiting],
      ['B'.repeat(32), 'https://live.example/write', 'task', undefined],
    );
    const done = await tool(runner, 'browser_job_live', { task_id: taskId, done: true });
    assert.equal(done.ok, true, JSON.stringify(done.body));
    live = ok(await api.get(`${BASE}/screen/live`, owner));
    job = (live.jobs as Json[]).find((j) => j.taskId === taskId);
    assert.equal(job?.done, true, '끝나도 잠깐 남아 마지막 화면');
  });

  test('내가 하기 · 돌려주기: 관문이 있는 도는 일만, 러너의 답에 held가 실린다', async () => {
    const taskId = await siteTask();
    const noGate = await tool(runner, 'browser_job_live', {
      task_id: taskId,
      tab_id: 'C'.repeat(32),
    });
    assert.equal(noGate.ok, true, JSON.stringify(noGate.body));
    const refused = await api.request('POST', `${BASE}/screen/owner`, owner, {
      taskId,
      owner: 'me',
    });
    assert.equal(refused.status, 404, '관문이 없는 일은 쥘 수 없다');
    await tool(runner, 'browser_job_live', {
      task_id: taskId,
      tab_id: 'C'.repeat(32),
      can_hold: true,
    });
    const held = ok(
      await api.request('POST', `${BASE}/screen/owner`, owner, { taskId, owner: 'me' }),
    );
    const mine = (held.jobs as Json[]).find((j) => j.taskId === taskId);
    assert.equal(mine?.owner, 'me');
    assert.equal(typeof mine?.holdUntil, 'string');
    const told = await tool(runner, 'browser_job_live', {
      task_id: taskId,
      tab_id: 'C'.repeat(32),
      can_hold: true,
    });
    assert.equal(told.body.held, true, '러너는 AI의 명령을 붙잡는다');
    ok(await api.request('POST', `${BASE}/screen/owner`, owner, { taskId, owner: 'task' }));
    const back = await tool(runner, 'browser_job_live', {
      task_id: taskId,
      tab_id: 'C'.repeat(32),
      can_hold: true,
    });
    assert.equal(back.body.held, false, '돌려주면 AI가 이어 간다');
  });

  test('이상한 탭 id · 주인은 400, 도는 일이 아니면 404', async () => {
    const bad = await tool(runner, 'browser_job_live', { task_id: randomUUID(), tab_id: '../x' });
    assert.equal(bad.ok, false);
    const badOwner = await api.request('POST', `${BASE}/screen/owner`, owner, {
      taskId: randomUUID(),
      owner: 'ai',
    });
    assert.equal(badOwner.status, 400, badOwner.text);
    const none = await api.request('POST', `${BASE}/screen/owner`, owner, {
      taskId: randomUUID(),
      owner: 'me',
    });
    assert.equal(none.status, 404, none.text);
  });

  test('러너가 묻는 browser_tab_pending에 사이트 동시 수가 실린다', async () => {
    const pending = await tool(runner, 'browser_tab_pending');
    assert.equal(pending.ok, true, JSON.stringify(pending.body));
    assert.equal(pending.body.site_limit, 3, '기본 3 (browser-tabs 설정 siteConcurrency)');
    assert.equal(pending.body.human_busy, undefined, '사람 우선은 없앴다 (2026-12-03)');
  });
});
