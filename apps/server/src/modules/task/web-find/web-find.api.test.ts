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

  test('이어 묻기: 끝난 마지막 찾기에만, 조건 · 앞 차례를 물려받고 로그인은 적힌 곳만', async (t) => {
    ok(await api.request('POST', '/api/plugins/browser-tabs/enable', owner));
    t.after(() => api.request('POST', '/api/plugins/browser-tabs/disable', owner));
    const ask = (body: Json) =>
      api.request('POST', '/api/web-finds', owner, { requestId: randomUUID(), ...body });

    const first = ok(await ask({ q: '부산 맛집', conditions: ['혼밥'] }), 201);
    const early = await ask({ q: '더 싼 곳', followsId: first.id });
    assert.equal(early.status, 409, early.text);
    assert.match(early.text, /끝나면/);

    const job = await jobOf((j) => j.task.payload.webFindId === first.id);
    const done = await call(job.run_token, 'web_find_result', {
      web_find_id: first.id,
      summary: '두 곳',
      cards: [
        {
          title: '국밥집',
          source: '네이버 블로그',
          url: 'https://blog.example.com/a',
          why: '혼밥 자리',
          verified: 'reviews',
        },
      ],
      sources: [
        { name: '인스타그램', login_url: 'https://www.instagram.com/accounts/login/' },
        { name: '구글', blocked: true },
      ],
      offer_project: '표로 모아 달라고 했어요',
      done: true,
    });
    assert.equal(done.done, true);
    const closed = ok(await api.get(`/api/web-finds/${first.id}`, owner));
    assert.equal(closed.result.sources[0].loginUrl, 'https://www.instagram.com/accounts/login/');
    assert.equal(closed.result.offerProject, '표로 모아 달라고 했어요');

    const stranger = await ask({ q: '더 싼 곳', followsId: first.id, logins: ['example.com'] });
    assert.equal(stranger.status, 422, stranger.text);
    assert.match(stranger.text, /로그인이 필요하다고 적힌 곳/);

    const next = ok(
      await ask({ q: '더 싼 곳', followsId: first.id, logins: ['WWW.Instagram.com'] }),
      201,
    );
    assert.deepEqual(next.conditions, ['혼밥'], '조건을 비우면 앞 찾기의 조건');
    assert.deepEqual(next.logins, ['instagram.com']);
    assert.deepEqual(
      next.earlier.map((e: Json) => e.q),
      ['부산 맛집'],
    );
    assert.equal(next.nextId, null);

    const twice = await ask({ q: '또', followsId: first.id });
    assert.equal(twice.status, 409, twice.text);
    assert.match(twice.text, /마지막 찾기/);
    assert.equal(ok(await api.get(`/api/web-finds/${first.id}`, owner)).nextId, next.id);

    const job2 = await jobOf((j) => j.task.payload.webFindId === next.id);
    assert.match(job2.instruction, /앞에서 찾은 것/);
    assert.match(job2.instruction, /부산 맛집[\s\S]*국밥집/);
    assert.match(job2.instruction, /instagram\.com/);

    // 로그인 읽기는 고른 곳(과 그 하위 도메인)만: 허락은 일에 봉인돼 AI가 정하지 못한다
    const login = await call(job2.run_token, 'browser_read', {
      request_id: randomUUID(),
      urls: ['https://www.instagram.com/p/abc/'],
      login: true,
    });
    assert.equal(login.error, undefined, JSON.stringify(login));
    const [row] = await api.service(Database).sql<{ login_host: string | null }[]>`
      SELECT login_host FROM browser_tabs.reads WHERE id = ${String((login.reads as Json[])[0]?.id)}`;
    assert.equal(row?.login_host, 'instagram.com');
    const elsewhere = await call(job2.run_token, 'browser_read', {
      request_id: randomUUID(),
      urls: ['https://example.com/'],
      login: true,
    });
    assert.match(elsewhere.error, /로그인해 둔 곳만/);
    const firstLogin = await call(job.run_token, 'browser_read', {
      request_id: randomUUID(),
      urls: ['https://www.instagram.com/'],
      login: true,
    });
    assert.ok(firstLogin.error, '로그인을 고르지 않은 찾기의 일은 못 한다');

    const { items } = ok(await api.get('/api/web-finds', owner));
    const ids = (items as Json[]).map((i) => i.id);
    assert.ok(ids.includes(next.id) && !ids.includes(first.id), '최근 목록은 흐름의 마지막만');
    assert.equal((await ask({ q: '없음', followsId: randomUUID() })).status, 404);
  });

  test('프로젝트로 정리: 흐름 전체를 묶고 문서를 프로젝트 폴더에, 다른 프로젝트는 409', async (t) => {
    ok(await api.request('POST', '/api/plugins/browser-tabs/enable', owner));
    t.after(() => api.request('POST', '/api/plugins/browser-tabs/disable', owner));
    const mark = randomUUID().slice(0, 8);
    const first = ok(
      await api.request('POST', '/api/web-finds', owner, {
        requestId: randomUUID(),
        q: `캠핑 의자 ${mark}`,
      }),
      201,
    );
    const job = await jobOf((j) => j.task.payload.webFindId === first.id);
    await call(job.run_token, 'web_find_result', {
      web_find_id: first.id,
      summary: '가벼운 의자 하나',
      cards: [
        {
          title: '접이 의자',
          source: '공식 사이트',
          url: 'https://shop.example.com/chair',
          why: '1kg 아래',
          verified: 'source',
        },
      ],
      done: true,
    });

    const body = { requestId: randomUUID() };
    assert.equal(
      (
        await api.request(
          'POST',
          `/api/web-finds/${first.id}/project`,
          TestUser.visitor,
          body,
          writer,
        )
      ).status,
      403,
    );
    const filed = ok(
      await api.request('POST', `/api/web-finds/${first.id}/project`, owner, body),
      201,
    );
    assert.ok(filed.projectId);
    assert.equal(filed.projectName, `캠핑 의자 ${mark}`, '이름은 첫 물음');
    const again = ok(
      await api.request('POST', `/api/web-finds/${first.id}/project`, owner, body),
      201,
    );
    assert.equal(again.projectId, filed.projectId, '같은 requestId는 한 번');

    await drain();
    await drain();
    const top = ok(await api.get(`/api/drive?projectId=${filed.projectId}`, owner));
    const docs = (top.folders as Json[]).find((f) => f.name === '문서') as Json;
    const inDocs = ok(await api.get(`/api/drive?folderId=${docs.id}`, owner));
    const file = (inDocs.files as Json[]).find((f) => f.name === `찾기 · 캠핑 의자 ${mark}`);
    assert.ok(file, JSON.stringify(inDocs.files));
    const doc = ok(await api.get(`/api/drive/files/${file.id}/doc`, owner));
    assert.match(JSON.stringify(doc), /접이 의자/);

    // 이어 물은 찾기는 프로젝트를 물려받고, 끝나면 같은 문서의 새 버전
    const next = ok(
      await api.request('POST', '/api/web-finds', owner, {
        requestId: randomUUID(),
        q: '더 가벼운 것',
        followsId: first.id,
      }),
      201,
    );
    assert.equal(next.projectId, filed.projectId);
    const job2 = await jobOf((j) => j.task.payload.webFindId === next.id);
    await call(job2.run_token, 'web_find_result', { web_find_id: next.id, done: true });
    await drain();
    await drain();
    const after = (ok(await api.get(`/api/drive?folderId=${docs.id}`, owner)).files as Json[]).find(
      (f) => f.id === file.id,
    ) as Json;
    assert.equal(after.revision, 2);

    // 다른 프로젝트로는 다시 정리하지 못한다
    const other = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        kind: 'plain',
        name: `다른 ${mark}`,
      }),
      201,
    );
    const moved = await api.request('POST', `/api/web-finds/${next.id}/project`, owner, {
      requestId: randomUUID(),
      projectId: other.id,
    });
    assert.equal(moved.status, 409, moved.text);
  });
});
