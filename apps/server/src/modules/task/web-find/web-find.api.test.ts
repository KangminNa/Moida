import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, OutboxWorker } from '../../platform';

// 찾기 (2026-12-12): 관리자가 물음을 내면 리서처 에이전트의 일(web_find)이 열리고, 그 일의 작업 토큰만
// web_find_result로 결과를 쓴다. 상태는 일에서 읽고, done이면 닫혀 더 쓰지 못한다. 진짜 AI 없이 작업 토큰으로 부른다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let runner: string;
let worker: OutboxWorker;
/** write 권한을 준 기기. 관리 일은 이 기기에게도 막혀야 한다 */
let writer: Readonly<Record<string, string>>;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

async function call(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as {
    isError?: boolean;
    structuredContent?: Json;
    content?: { text: string }[];
  };
  if (result.isError) return { error: result.content?.map((c) => c.text).join(' ') ?? '' };
  return result.structuredContent ?? {};
}

/** 맞는 일이 나올 때까지 빌린다 (앞 시험의 일이 남아 있으면 비워 가며) */
async function jobOf(match: (j: Json) => boolean): Promise<Json> {
  let empty = 0;
  for (let i = 0; i < 100 && empty < 3; i++) {
    const { jobs } = await call(runner, 'next_jobs', { limit: 5 });
    const found = (jobs as Json[]).find(match);
    if (found) return found;
    if ((jobs as Json[]).length > 0) continue;
    empty += 1;
    await drain();
  }
  throw new Error('일을 빌리지 못했다');
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  worker = api.service(OutboxWorker);
  const db = api.service(Database);
  await db.sql`UPDATE task.agents SET status = 'active' WHERE preset = 'researcher' AND deleted_at IS NULL`;
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'web-find-writer')}` };
  runner = await api.connectDevice(owner, 'web-find-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'web-find-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
});
after(() => api.close());

describe('찾기 (/api/web-finds · web_find_result)', () => {
  test('방문자와 write 기기는 보지도 만들지도 못한다 (403)', async () => {
    for (const headers of [{}, writer]) {
      const list = await api.request('GET', '/api/web-finds', TestUser.visitor, undefined, headers);
      assert.equal(list.status, 403, list.text);
      const made = await api.request(
        'POST',
        '/api/web-finds',
        TestUser.visitor,
        { requestId: randomUUID(), q: '막힘' },
        headers,
      );
      assert.equal(made.status, 403, made.text);
    }
  });

  test('서버 브라우저(browser-tabs)가 꺼져 있으면 열지 않는다 (422), 모양이 틀리면 400', async () => {
    const off = await api.request('POST', '/api/web-finds', owner, {
      requestId: randomUUID(),
      q: '제주 숙소',
    });
    assert.equal(off.status, 422, off.text);
    assert.match(off.text, /browser-tabs/);
    const bad = await api.request('POST', '/api/web-finds', owner, { requestId: randomUUID() });
    assert.equal(bad.status, 400, bad.text);
    assert.ok((bad.json().fields as Record<string, string>).q);
  });

  test('물음 → 리서처의 일 → 그 일의 토큰만 결과를 쓰고, done이면 닫힌다', async (t) => {
    ok(await api.request('POST', '/api/plugins/browser-tabs/enable', owner));
    t.after(() => api.request('POST', '/api/plugins/browser-tabs/disable', owner));

    const requestId = randomUUID();
    const body = { requestId, q: ' 제주 숙소 12월 ', conditions: ['바다뷰', '바다뷰', ' '] };
    const made = ok(await api.request('POST', '/api/web-finds', owner, body), 201);
    assert.equal(made.q, '제주 숙소 12월');
    assert.deepEqual(made.conditions, ['바다뷰'], '빈 칸 · 같은 조건은 하나로');
    assert.equal(made.state, 'queued');
    assert.equal(made.result, null);
    const again = ok(await api.request('POST', '/api/web-finds', owner, body), 201);
    assert.equal(again.id, made.id, '같은 requestId는 처음 것');

    const job = await jobOf((j) => j.task.payload.webFindId === made.id);
    assert.equal(job.task.kind, 'web_find');
    assert.equal(job.skill, 'moida-find');
    assert.match(job.instruction, /바다뷰/);
    const running = ok(await api.get(`/api/web-finds/${made.id}`, owner));
    assert.equal(running.state, 'running', '일을 빌리면 찾는 중');

    const { tools } = (await api.mcp(job.run_token, 'tools/list', {})).json().result as {
      tools: { name: string }[];
    };
    const names = tools.map((x) => x.name).sort();
    assert.ok(names.includes('web_find_result') && names.includes('browser_read'), names.join());
    assert.ok(!names.includes('delegate_task'), '찾기 일은 정한 도구만');

    const card = {
      title: '바다 앞 숙소',
      source: '네이버 블로그',
      url: 'https://blog.example.com/1',
      facts: [{ label: '1박', value: '9만원' }],
      why: '12월 · 바다뷰 · 10만원 아래',
      verified: 'source',
    };
    const bad = await call(job.run_token, 'web_find_result', {
      web_find_id: made.id,
      cards: [{ ...card, url: 'javascript:alert(1)' }],
      done: false,
    });
    assert.match(bad.error, /http · https/);

    const partial = await call(job.run_token, 'web_find_result', {
      web_find_id: made.id,
      conditions: [
        { text: '바다뷰', must: true },
        { text: '1박 10만원 이하', assumed: true },
      ],
      cards: [card],
      sources: [
        { name: '네이버 블로그', read: 3 },
        { name: '구글', blocked: true },
      ],
      done: false,
    });
    assert.deepEqual(partial, { web_find_id: made.id, done: false });
    const mid = ok(await api.get(`/api/web-finds/${made.id}`, owner));
    assert.equal(mid.state, 'running');
    assert.equal(mid.result.cards[0].readId, null);
    assert.deepEqual(mid.result.conditions[1], {
      text: '1박 10만원 이하',
      must: false,
      assumed: true,
    });
    assert.equal(mid.result.sources[1].blocked, true);

    const done = await call(job.run_token, 'web_find_result', {
      web_find_id: made.id,
      summary: '조건에 맞는 곳 하나',
      cards: [card],
      dropped: [{ title: '산 쪽 숙소', url: 'https://example.com/2', reason: '바다가 안 보여요' }],
      relax: ['12만원 이하로'],
      done: true,
    });
    assert.equal(done.done, true);
    const closed = ok(await api.get(`/api/web-finds/${made.id}`, owner));
    assert.equal(closed.state, 'done');
    assert.equal(closed.result.dropped.length, 1);
    assert.ok(closed.doneAt);
    const late = await call(job.run_token, 'web_find_result', { web_find_id: made.id, done: true });
    assert.match(late.error, /이미 끝난/);

    const other = ok(
      await api.request('POST', '/api/web-finds', owner, { requestId: randomUUID(), q: '다른 것' }),
      201,
    );
    const stranger = await call(job.run_token, 'web_find_result', {
      web_find_id: other.id,
      done: true,
    });
    assert.match(stranger.error, /없는 찾기/, '다른 찾기는 있는지도 모른다');

    const { items } = ok(await api.get('/api/web-finds', owner));
    const line = (items as Json[]).find((i) => i.id === made.id) as Json;
    assert.equal(line.state, 'done');
    assert.equal(line.cards, 1);
    assert.equal((await api.get(`/api/web-finds/${randomUUID()}`, owner)).status, 404);
  });
});
