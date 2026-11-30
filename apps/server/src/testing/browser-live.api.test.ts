import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { OutboxWorker } from '../modules/platform';
import { ApiClient, TestUser } from './api-client';

// 대화 옆 칸 화면 · 사이트 단위 잠금 · 사람 우선 (browser-tabs 0.23, 2026-11-30).
// 러너가 browser_job_live로 그 일의 탭 · 기다림을 알리고, 관리자는 screen/live로 보고 screen/yield로 "지금 하게 하기"를 누른다.
// 사람이 쓰는 중의 기록(screen/control)은 브라우저가 있어야 해 server/screen.test.ts가 가짜 CDP로 본다.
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

describe('대화 옆 칸 화면 · 사람 우선 (2026-11-30)', () => {
  test('방문자 · write 기기는 도는 일 보기 · 지금 하게 하기를 못 한다 (403)', async () => {
    for (const headers of [{}, writer]) {
      const list = await api.request(
        'GET',
        `${BASE}/screen/live`,
        TestUser.visitor,
        undefined,
        headers,
      );
      assert.equal(list.status, 403, list.text);
      const go = await api.request(
        'POST',
        `${BASE}/screen/yield`,
        TestUser.visitor,
        { domain: 'a.com' },
        headers,
      );
      assert.equal(go.status, 403, go.text);
    }
  });

  test('러너가 알린 일의 탭 · 기다림을 관리자가 보고, 그 일을 쥐지 않은 러너는 알리지 못한다', async () => {
    const taskId = await siteTask();
    const refused = await tool(other, 'browser_job_live', {
      task_id: taskId,
      tab_id: 'A'.repeat(32),
    });
    assert.equal(refused.ok, false, '임대를 쥐지 않은 러너');
    const waiting = await tool(runner, 'browser_job_live', {
      task_id: taskId,
      waiting: 'live.example',
    });
    assert.equal(waiting.ok, true, JSON.stringify(waiting.body));
    assert.equal(waiting.body.waiting, 'live.example');
    let live = ok(await api.get(`${BASE}/screen/live`, owner));
    let job = (live.jobs as Json[]).find((j) => j.taskId === taskId);
    assert.equal(job?.waiting, 'live.example');
    assert.equal(
      typeof job?.waitingSince,
      'string',
      '기다린 때 (10분 넘으면 옆 칸이 지금 하게 하기를 띄운다)',
    );
    const moved = await tool(runner, 'browser_job_live', {
      task_id: taskId,
      tab_id: 'B'.repeat(32),
      page_url: 'https://live.example/write',
    });
    assert.equal(moved.ok, true, JSON.stringify(moved.body));
    live = ok(await api.get(`${BASE}/screen/live`, owner));
    job = (live.jobs as Json[]).find((j) => j.taskId === taskId);
    assert.deepEqual(
      [job?.tabId, job?.url, job?.waiting],
      ['B'.repeat(32), 'https://live.example/write', null],
    );
    const done = await tool(runner, 'browser_job_live', { task_id: taskId, done: true });
    assert.equal(done.ok, true, JSON.stringify(done.body));
    live = ok(await api.get(`${BASE}/screen/live`, owner));
    assert.equal(
      (live.jobs as Json[]).find((j) => j.taskId === taskId)?.done,
      true,
      '끝나도 잠깐 남아 마지막 화면',
    );
  });

  test('이상한 탭 id · 도메인은 400, 지금 하게 하기는 목록을 돌려준다', async () => {
    const taskId = randomUUID();
    const bad = await tool(runner, 'browser_job_live', { task_id: taskId, tab_id: '../x' });
    assert.equal(bad.ok, false);
    const badDomain = await api.request('POST', `${BASE}/screen/yield`, owner, { domain: 'a b' });
    assert.equal(badDomain.status, 400, badDomain.text);
    const yielded = ok(
      await api.request('POST', `${BASE}/screen/yield`, owner, { domain: 'live.example' }),
    );
    assert.ok(Array.isArray(yielded.jobs) && Array.isArray(yielded.human));
  });

  test('러너가 묻는 browser_tab_pending에 사이트 동시 수와 사람이 쓰는 중인 사이트가 실린다', async () => {
    const pending = await tool(runner, 'browser_tab_pending');
    assert.equal(pending.ok, true, JSON.stringify(pending.body));
    assert.equal(pending.body.site_limit, 3, '기본 3 (browser-tabs 설정 siteConcurrency)');
    assert.deepEqual(pending.body.human_busy, []);
  });
});
