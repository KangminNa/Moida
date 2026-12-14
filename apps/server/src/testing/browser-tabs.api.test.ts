import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { Database, DomainEvent, Outbox, OutboxWorker } from '../modules/platform';
import { ApiClient, TestUser } from './api-client';
import { DesignPlan } from './design-plan';

// 기능 패키지 browser-tabs의 브라우저 에이전트 (2차 3단계 서버 브라우저 목표, 2026-11-14).
// 사이트 일 맡기기(둘러보기는 2026-12-06 B4에 없앴다), 러너의 browser_job · 단계 화면 · 로그인 필요 · 결재된 클릭(붙잡기 → 승인 → 누르기 · 바뀜),
// 세션 지우기, 브라우저 일의 위임 규칙(대표 · 에이전트 모두 맡긴다, 2026-11-28). 보는 사람별: 방문자 · write 기기 · 러너(쥔 · 쥐지 않은) · 에이전트 · 관리자.
// 브라우저는 없다 (러너 쪽은 apps/runner의 단위 · 통합 테스트가 진짜 Chromium으로 본다).

type Json = Record<string, unknown>;
const BASE = '/api/p/browser-tabs';
const SITE = {
  name: '시험 블로그',
  startUrl: 'https://blog.example/write',
  origins: ['https://blog.example'],
};
/** 앞부분만 JPEG인 작은 그림 (서버는 형식을 앞부분으로 본다) */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64');
const FINGERPRINT = 'a'.repeat(64);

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
const drain = async () => {
  const worker = api.service(OutboxWorker);
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
};

async function tool(
  token: string,
  name: string,
  args: Json = {},
): Promise<{ ok: boolean; body: Json }> {
  const res = await api.mcp(token, 'tools/call', {
    name,
    arguments: await DesignPlan.before(api, token, name, args),
  });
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

/** 서버 브라우저 일을 받는 러너 (권한 server, ApiClient.browserRunner) */
async function newRunner(name: string): Promise<string> {
  return (await api.browserRunner(owner, name)).token;
}

async function newAgent(name: string, more: Json = {}): Promise<string> {
  const made = await api.request('POST', '/api/agents', owner, {
    requestId: randomUUID(),
    name,
    tool: 'claude',
    approvalActions: ['browser.site.publish', 'browser.site.login'],
    ...more,
  });
  return String(ok(made, 201).id);
}

const newSite = async (): Promise<Json> =>
  ok(await api.request('POST', `${BASE}/sites`, owner, SITE));

/** 맡긴 일(제목에 표시)을 러너가 빌린다. 같은 DB의 다른 시험이 남긴 일이 먼저 올 수 있어 그 일이 올 때까지 */
async function leased(mark: string, token = runner): Promise<Json> {
  for (let round = 0; round < 20; round++) {
    const next = await tool(token, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
      own_logins: ['claude'],
      browser: true,
    });
    const job = (next.body.jobs as Json[]).find((j) =>
      String((j.task as Json).title).includes(mark),
    );
    if (job) return job;
  }
  throw new Error(`빌린 일이 없다: ${mark}`);
}

/** 사이트에 일을 맡기고 러너가 빌린다 */
async function siteJob(site: Json): Promise<{ job: Json; taskId: string; run: string }> {
  const mark = randomUUID().slice(0, 8);
  ok(
    await api.request('POST', `${BASE}/sites/${site.id}/tasks`, owner, {
      requestId: randomUUID(),
      instruction: `글을 채워 주세요 ${mark}`,
      agentId,
    }),
  );
  await drain();
  const job = await leased(mark);
  return { job, taskId: String((job.task as Json).id), run: String(job.run_token) };
}

const hold = (taskId: string, more: Json = {}) =>
  tool(runner, 'browser_click_hold', {
    task_id: taskId,
    tab_id: 'A'.repeat(32),
    page_url: 'https://blog.example/write?draft=1',
    page_title: '글쓰기',
    role: 'button',
    name: '게시',
    nth: 0,
    box: { x: 10, y: 20, width: 80, height: 30 },
    fingerprint: FINGERPRINT,
    note: '제목과 본문을 채웠어요',
    image: JPEG,
    ...more,
  });

/** 붙잡고 러너가 작업 토큰으로 클릭 결재를 올린다 */
async function heldClick(
  taskId: string,
  run: string,
): Promise<{ clickId: string; approval: Json }> {
  const held = await hold(taskId);
  assert.equal(held.ok, true, JSON.stringify(held.body));
  const asked = await tool(run, 'request_approval', {
    request_id: `click-${held.body.click_id}`,
    action: 'browser.site.publish',
    target_kind: 'browser_click',
    target_id: held.body.click_id,
    target_version: held.body.version,
    note: '게시 버튼',
  });
  assert.equal(asked.ok, true, JSON.stringify(asked.body));
  const approval = ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner));
  return { clickId: String(held.body.click_id), approval };
}

const decide = async (approval: Json, decision: string, note?: string) => {
  ok(
    await api.request('POST', `/api/approvals/${approval.id}/decide`, owner, {
      version: approval.version,
      decision,
      ...(note ? { note } : {}),
    }),
  );
  await drain();
};
const taskOf = async (id: string): Promise<Json> => ok(await api.get(`/api/tasks/${id}`, owner));
const clickOf = async (id: string): Promise<Json> =>
  ok(await api.get(`${BASE}/clicks/${id}`, owner));

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'browser-writer')}` };
  runner = await newRunner('브라우저 러너');
  other = await newRunner('다른 러너');
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  ok(await api.request('POST', '/api/plugins/browser-tabs/enable', owner));
  agentId = await newAgent('브라우저 에이전트');
});
after(async () => {
  // 다음 시험 파일이 보는 도구 목록이 패키지 상태에 흔들리지 않게 끄고 끝낸다
  await api.request('POST', '/api/plugins/browser-tabs/disable', owner);
  await api.close();
});

describe('브라우저 에이전트: 관리자 입구', () => {
  test('방문자 · write 기기는 사이트 · 클릭 · 화면 · 세션 지우기를 못 한다 (403)', async () => {
    const id = randomUUID();
    const calls = [
      ['GET', `${BASE}/sites`, undefined],
      ['POST', `${BASE}/sites`, SITE],
      ['POST', `${BASE}/sites/${id}/clear-session`, {}],
      ['GET', `${BASE}/clicks`, undefined],
      ['GET', `${BASE}/clicks/${id}`, undefined],
      ['POST', `${BASE}/clicks/${id}/manual`, { version: 1, done: true }],
      ['GET', `${BASE}/shots?taskId=${id}`, undefined],
      ['GET', `${BASE}/shots/${id}`, undefined],
      ['GET', `${BASE}/screen`, undefined],
      ['GET', `${BASE}/screen/stream`, undefined],
      ['POST', `${BASE}/screen/clear`, { scope: 'all' }],
    ] as const;
    for (const [method, path, body] of calls)
      for (const headers of [{}, writer]) {
        const res = await api.request(method, path, TestUser.visitor, body, headers);
        assert.equal(res.status, 403, `${method} ${path}: ${res.text}`);
      }
  });

  test('사이트는 관리자만 등록하고 출처 모양 · 시작 주소를 본다. 로그인 필요 표시는 비어 있다', async () => {
    const site = await newSite();
    assert.deepEqual(site.origins, ['https://blog.example']);
    assert.equal(site.loginNeededAt, null);
    for (const bad of [
      { ...SITE, origins: ['https://blog.example/path'] },
      { ...SITE, origins: ['*.example.com'] },
      { ...SITE, origins: ['https://blog.example', 'https://*.co.kr'] },
      { ...SITE, origins: ['https://blog.example', 'https://*.github.io'] },
      { ...SITE, origins: ['https://blog.example', 'https://*.com'] },
      { ...SITE, origins: ['https://blog.example', 'http://*.cdn-blog.example'] },
      { ...SITE, startUrl: 'https://other.example/' },
    ])
      assert.equal((await api.request('POST', `${BASE}/sites`, owner, bad)).status, 422);
    // 하위 도메인 와일드카드 (2026-11-29): 등록 도메인 아래만, 시작 주소가 그 안이어도 된다
    const wild = ok(
      await api.request('POST', `${BASE}/sites`, owner, {
        ...SITE,
        startUrl: 'https://www.wild-blog.example/',
        origins: ['https://*.wild-blog.example'],
      }),
    );
    assert.deepEqual(wild.origins, ['https://*.wild-blog.example']);
    const path = `${BASE}/sites/${site.id}`;
    const changed = ok(
      await api.request('PATCH', path, owner, { version: site.version, name: '새 이름' }),
    );
    assert.equal(
      (await api.request('PATCH', path, owner, { version: site.version, name: 'x' })).status,
      409,
    );
    ok(await api.request('DELETE', path, owner, { version: changed.version }));
  });

  test('영상의 관리자 확인(GET /viewer)은 없다. 화면 · 세션 지우기는 브라우저가 없으면 502', async () => {
    assert.equal((await api.request('GET', `${BASE}/viewer`, owner)).status, 404);
    const none = await api.request('GET', `${BASE}/screen`, owner);
    assert.equal(none.status, 502, none.text);
    const site = await newSite();
    const clear = await api.request('POST', `${BASE}/sites/${site.id}/clear-session`, owner, {});
    assert.equal(clear.status, 502, clear.text);
    assert.match(clear.text, /서버 브라우저가 꺼져 있거나/);
    const missing = await api.request(
      'POST',
      `${BASE}/sites/${randomUUID()}/clear-session`,
      owner,
      {},
    );
    assert.equal(missing.status, 404);
    // 쿠키 · 캐시 지우기 (2026-11-29): 모양이 틀리면 400, 브라우저가 없으면 502
    const tab = 'A'.repeat(32);
    for (const bad of [{ scope: 'some' }, { scope: 'site' }, { scope: 'site', tab: '../json' }])
      assert.equal((await api.request('POST', `${BASE}/screen/clear`, owner, bad)).status, 400);
    for (const body of [{ scope: 'site', tab }, { scope: 'all' }]) {
      const res = await api.request('POST', `${BASE}/screen/clear`, owner, body);
      assert.equal(res.status, 502, res.text);
    }
  });

  test('화면 흘려보내기(SSE)는 압축 · 버퍼 없이 열리고, 브라우저가 없으면 problem 사건을 보내고 닫는다', async () => {
    const res = await api.request('GET', `${BASE}/screen/stream?width=1170`, owner);
    assert.equal(res.status, 200, res.text);
    assert.match(String(res.header('content-type')), /^text\/event-stream/);
    assert.equal(res.header('cache-control'), 'no-store, no-transform');
    assert.ok(res.text.startsWith(': 연결됨\n\n'), res.text);
    assert.match(res.text, /event: problem\ndata: \{"message":"[^"]*서버 브라우저가 꺼져 있거나/);
    const bad = await api.request('GET', `${BASE}/screen/stream?width=wide`, owner);
    assert.equal(bad.status, 400, bad.text);
  });

  test('둘러보기는 없앴다 (B4): explore는 404, 대상 없는 browse는 만들지 못하고, 그 전에 쌓인 일은 browser_job이 거절', async () => {
    const gone = await api.request('POST', `${BASE}/explore`, owner, {
      requestId: randomUUID(),
      instruction: '노트북 가격 비교',
    });
    assert.equal(gone.status, 404, gone.text);
    const made = await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      kind: 'browse',
      instruction: '노트북 가격 비교',
      agentId,
    });
    assert.equal(made.status, 422, made.text);
    assert.match(made.text, /browse 일은 사이트가 있어야 해요/);
    // B4 전에 대기열에 쌓인 둘러보기: 대상을 지운 일로 흉내 낸다
    const { taskId } = await siteJob(await newSite());
    await api.service(Database).sql`
      UPDATE task.tasks SET target_kind = NULL, target_id = NULL, base_version = NULL WHERE id = ${taskId}`;
    const plan = await tool(runner, 'browser_job', { task_id: taskId });
    assert.equal(plan.ok, false);
    assert.match(JSON.stringify(plan.body), /둘러보기는 없앴어요/);
  });
});

describe('브라우저 에이전트: 결재된 클릭', () => {
  test('사이트 일: browser_job · 단계 화면 · 붙잡기 → 결재 → 그 러너만 가져가 누르면 작업이 끝난다', async () => {
    const site = await newSite();
    const { job, taskId, run } = await siteJob(site);
    assert.deepEqual(job.target, { kind: 'browser_site', id: site.id, version: site.version });
    assert.equal(
      ((job.task as Json).payload as Json).site,
      undefined,
      '사이트 값은 payload에 싣지 않는다',
    );

    assert.equal(
      (await tool(other, 'browser_job', { task_id: taskId })).ok,
      false,
      '쥐지 않은 러너',
    );
    const plan = await tool(runner, 'browser_job', { task_id: taskId });
    assert.deepEqual(plan.body, {
      mode: 'site',
      site: {
        id: site.id,
        version: site.version,
        name: SITE.name,
        start_url: SITE.startUrl,
        origins: SITE.origins,
      },
      login_needed: false,
      held: null,
      build: null,
      click_plan: null,
      uploaded: null,
      helped: null,
      here: null,
    });
    const step = await tool(runner, 'browser_shot_save', {
      task_id: taskId,
      url: SITE.startUrl,
      title: '편집기',
      image: JPEG,
    });
    assert.deepEqual(step.body, { id: step.body.id, seq: 1 });
    const png = await tool(runner, 'browser_shot_save', {
      task_id: taskId,
      image: Buffer.from('GIF89a').toString('base64'),
    });
    assert.equal(png.ok, false, 'JPEG · PNG만');

    const outside = await hold(taskId, { page_url: 'https://evil.example/write' });
    assert.equal(outside.ok, false);
    assert.match(JSON.stringify(outside.body), /허용 출처 밖/);
    const { clickId, approval } = await heldClick(taskId, run);
    assert.equal((await taskOf(taskId)).status, 'waiting');
    const card = await clickOf(clickId);
    assert.equal(card.status, 'held');
    assert.equal(card.beforeImage, JPEG);
    assert.deepEqual(card.box, { x: 10, y: 20, width: 80, height: 30 });
    assert.equal(card.siteName, SITE.name);

    assert.deepEqual((await tool(runner, 'browser_click_next')).body, { click: null }, '승인 전');
    await decide(approval, 'approve');
    assert.equal((await clickOf(clickId)).status, 'approved');
    // 같은 승인 이벤트가 한 번 더 와도 (에이전트가 처리 표시 전에 멈춘 뒤) 승인된 클릭을 실패로 돌리지 않는다
    await api.service(Database).sql`
      UPDATE platform.outbox SET processed_at = NULL
      WHERE topic = 'task.approval.granted' AND payload->>'approvalId' = ${String(approval.id)}`;
    await drain();
    assert.equal((await clickOf(clickId)).status, 'approved');
    assert.equal((await taskOf(taskId)).status, 'running', '결과를 기다린다');
    assert.deepEqual(
      (await tool(other, 'browser_click_next')).body,
      { click: null },
      '붙잡은 러너만',
    );
    const next = (await tool(runner, 'browser_click_next')).body.click as Json;
    assert.deepEqual(
      [next.id, next.task_id, next.role, next.name, next.nth, next.fingerprint, next.page_url],
      [clickId, taskId, 'button', '게시', 0, FINGERPRINT, 'https://blog.example/write?draft=1'],
    );
    const saved = await tool(runner, 'browser_click_save', {
      id: clickId,
      version: next.version,
      outcome: 'clicked',
      after_url: 'https://blog.example/posts/1',
      image: JPEG,
      // 누른 뒤 확인 (L3): 러너가 결과 화면에서 고른 번호 · 제목만 (화면의 글은 오지 않는다)
      confirm: { state: 'done', reference: 'RS-1234', title: '게시 완료' },
    });
    assert.deepEqual(saved.body, { id: clickId, status: 'clicked' });
    const again = await tool(runner, 'browser_click_save', {
      id: clickId,
      version: next.version,
      outcome: 'clicked',
    });
    assert.equal(again.ok, false, '한 번만');
    await drain();
    assert.equal((await taskOf(taskId)).status, 'done');
    const done = await clickOf(clickId);
    assert.deepEqual(
      [done.status, done.afterUrl, done.afterImage, done.afterKind],
      ['clicked', 'https://blog.example/posts/1', JPEG, 'after'],
    );
    assert.deepEqual(done.confirm, { state: 'done', reference: 'RS-1234', title: '게시 완료' });
    const { shots } = ok(await api.get(`${BASE}/shots?taskId=${taskId}`, owner)) as {
      shots: Json[];
    };
    assert.deepEqual(
      shots.map((s) => [s.seq, s.kind]),
      [
        [1, 'step'],
        [2, 'before'],
        [3, 'after'],
      ],
    );
    const one = ok(await api.get(`${BASE}/shots/${shots[0]?.id}`, owner));
    assert.deepEqual([one.image, one.mime], [JPEG, 'image/jpeg']);

    // 보관 기한 (개인정보 규칙 ④, 2026-11-28): 단계 화면 30일 · 누르기 전후 화면 90일. 다른 작업이 끝날 때 지운다
    const db = api.service(Database);
    await db.sql`UPDATE browser_tabs.shots SET created_at = now() - interval '31 days'
      WHERE task_id = ${taskId} AND kind = 'step'`;
    await db.sql`UPDATE browser_tabs.shots SET created_at = now() - interval '89 days'
      WHERE task_id = ${taskId} AND kind = 'before'`;
    await db.sql`UPDATE browser_tabs.shots SET created_at = now() - interval '91 days'
      WHERE task_id = ${taskId} AND kind = 'after'`;
    const later = await siteJob(await newSite());
    ok(
      await api.request('POST', `/api/tasks/${later.taskId}/cancel`, owner, {
        version: (await taskOf(later.taskId)).version,
      }),
    );
    await drain();
    const left = await db.sql`SELECT kind FROM browser_tabs.shots WHERE task_id = ${taskId}`;
    assert.deepEqual(
      left.map((r) => r.kind),
      ['before'],
      '30일 지난 단계 · 90일 지난 누른 뒤 화면은 지우고 89일 된 멈춘 화면은 남긴다',
    );
  });

  test('승인 뒤 페이지가 바뀌었으면 누르지 않고(changed) 작업은 실패, 관리자가 직접 한 것을 기록한다', async () => {
    const { taskId, run } = await siteJob(await newSite());
    const { clickId, approval } = await heldClick(taskId, run);
    await decide(approval, 'approve');
    const next = (await tool(runner, 'browser_click_next')).body.click as Json;
    const bad = await tool(runner, 'browser_click_save', {
      id: clickId,
      version: next.version,
      outcome: 'clicked',
      confirm: { state: 'paid' },
    });
    assert.equal(bad.ok, false, '확인 상태는 auth · done만');
    await tool(runner, 'browser_click_save', {
      id: clickId,
      version: next.version,
      outcome: 'changed',
      reason: '버튼이 달라요',
      image: JPEG,
    });
    await drain();
    const task = await taskOf(taskId);
    assert.equal(task.status, 'failed');
    assert.match(
      String((task.result as Json).error),
      /페이지가 바뀌어 누르지 않았어요 \(버튼이 달라요\)\. 콘솔 화면에서 직접/,
    );
    const changed = await clickOf(clickId);
    assert.deepEqual([changed.status, changed.afterKind], ['changed', 'changed']);
    const stale = await api.request('POST', `${BASE}/clicks/${clickId}/manual`, owner, {
      version: 1,
      done: true,
    });
    assert.equal(stale.status, 409);
    const manual = ok(
      await api.request('POST', `${BASE}/clicks/${clickId}/manual`, owner, {
        version: changed.version,
        done: true,
      }),
    );
    assert.deepEqual([manual.status, manual.reason], ['manual', '콘솔 화면에서 직접 눌렀어요']);
  });

  test('누르기 전 내용 확인 (2026-11-24): 붙잡은 클릭의 확인할 글자가 승인 화면과 누를 러너에게 간다. 5개를 넘으면 받지 않는다', async () => {
    const { taskId, run } = await siteJob(await newSite());
    const tooMany = await hold(taskId, { checks: ['a', 'b', 'c', 'd', 'e', 'f'] });
    assert.equal(tooMany.ok, false);
    // 사람이 넣을 칸 (개인정보 규칙 ①, 2026-11-28): 결제 수단 · 인증 번호 칸은 AI가 채우지 않고 승인 카드에서 사람이 넣는다
    const held = await hold(taskId, {
      checks: ['홍길동', '50,000원'],
      human_fields: ['카드 번호', '인증 번호'],
    });
    assert.equal(held.ok, true, JSON.stringify(held.body));
    const clickId = String(held.body.click_id);
    const shown = await clickOf(clickId);
    assert.deepEqual(shown.checks, ['홍길동', '50,000원'], '승인 화면에 보인다');
    assert.deepEqual(shown.humanFields, ['카드 번호', '인증 번호']);
    const asked = await tool(run, 'request_approval', {
      request_id: `click-${clickId}`,
      action: 'browser.site.publish',
      target_kind: 'browser_click',
      target_id: clickId,
      target_version: held.body.version,
      note: '결제 버튼',
    });
    assert.equal(asked.ok, true, JSON.stringify(asked.body));
    await decide(ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner)), 'approve');
    const next = (await tool(runner, 'browser_click_next')).body.click as Json;
    assert.deepEqual(next.checks, ['홍길동', '50,000원'], '누를 러너가 다시 본다');
  });

  test('승인된 클릭을 관리자가 직접 눌렀다고 기록하면 작업이 끝나고, 러너는 그 클릭을 가져가지 않는다', async () => {
    const { taskId, run } = await siteJob(await newSite());
    const { clickId, approval } = await heldClick(taskId, run);
    await decide(approval, 'approve');
    const click = await clickOf(clickId);
    ok(
      await api.request('POST', `${BASE}/clicks/${clickId}/manual`, owner, {
        version: click.version,
        done: true,
      }),
    );
    await drain();
    assert.equal((await taskOf(taskId)).status, 'done');
    assert.deepEqual((await tool(runner, 'browser_click_next')).body, { click: null });
  });

  test('클릭 결재에서 수정 요청이면 클릭을 닫고, 다시 빌린 일은 붙잡아 둔 페이지를 받는다', async () => {
    const { taskId, run } = await siteJob(await newSite());
    const { clickId, approval } = await heldClick(taskId, run);
    await decide(approval, 'revise', '제목을 바꿔 주세요');
    assert.equal((await clickOf(clickId)).status, 'dropped');
    const task = await taskOf(taskId);
    assert.equal(task.status, 'queued');
    const job = await leased(String(task.title));
    assert.deepEqual((job.target as Json).kind, 'browser_click');
    const plan = await tool(runner, 'browser_job', { task_id: taskId });
    assert.equal(plan.body.mode, 'site');
    assert.deepEqual(plan.body.held, {
      click_id: clickId,
      page_url: 'https://blog.example/write?draft=1',
      tab_id: 'A'.repeat(32),
    });
    const moved = await hold(taskId);
    assert.equal(moved.ok, true, '고친 뒤 다시 붙잡는다');
  });

  test('취소된 작업의 승인된 클릭은 누르지 않는다. 기다리는 클릭이 있는 사이트의 세션은 지우지 않는다 (409)', async () => {
    const site = await newSite();
    const { taskId, run } = await siteJob(site);
    const { clickId, approval } = await heldClick(taskId, run);
    const busy = await api.request('POST', `${BASE}/sites/${site.id}/clear-session`, owner, {});
    assert.equal(busy.status, 409, busy.text);
    // 쿠키 · 캐시 전부 지우기도 기다리는 클릭이 있으면 브라우저에 닿기 전에 409
    const all = await api.request('POST', `${BASE}/screen/clear`, owner, { scope: 'all' });
    assert.equal(all.status, 409, all.text);
    await decide(approval, 'approve');
    ok(
      await api.request('POST', `/api/tasks/${taskId}/cancel`, owner, {
        version: (await taskOf(taskId)).version,
      }),
    );
    await drain();
    assert.equal((await clickOf(clickId)).status, 'dropped');
    assert.deepEqual((await tool(runner, 'browser_click_next')).body, { click: null });
  });
});

describe('닫힌 클릭의 승인 카드 거두기 (2026-11-30)', () => {
  /** 코어가 결재를 닫지 않고 작업만 끝난 경우 (옛 데이터 · 다른 길로 끝난 일): 작업을 실패로 적고 바뀜 이벤트를 남긴다 */
  const endQuietly = async (taskId: string) => {
    const db = api.service(Database);
    await db.transaction(async (tx) => {
      const [row] = await tx<{ space_id: string; title: string }[]>`
        UPDATE task.tasks
           SET status = 'failed', wait_reason = NULL, wait_until = NULL, lease_until = NULL, leased_by = NULL,
               finished_at = now(), version = version + 1
         WHERE id = ${taskId} RETURNING space_id, title`;
      if (!row) throw new Error('작업이 없어요');
      await new Outbox(tx).publish([
        new DomainEvent('task.task.changed', 1, row.space_id, {
          taskId,
          status: 'failed',
          title: row.title,
          error: '시험: 끝남',
        }),
      ]);
    });
    await drain();
  };

  test('작업이 끝나 붙잡은 클릭을 닫으면 그 클릭의 기다리는 결재도 거둔다 (두 번 와도 같다)', async () => {
    const site = await newSite();
    const { taskId, run } = await siteJob(site);
    const { clickId, approval } = await heldClick(taskId, run);
    assert.equal(approval.status, 'pending');
    await endQuietly(taskId);
    assert.equal((await clickOf(clickId)).status, 'dropped');
    const after = ok(await api.get(`/api/approvals/${approval.id}`, owner));
    assert.equal(after.status, 'cancelled', '남은 카드가 없다');
    // 같은 이벤트가 다시 와도 결과가 같다
    await endQuietly(taskId);
    assert.equal(ok(await api.get(`/api/approvals/${approval.id}`, owner)).status, 'cancelled');
  });

  test('승인된 클릭은 작업이 끝나 닫혀도 결재를 건드리지 않는다. 방문자 · write 기기는 결재를 읽지 못한다', async () => {
    const site = await newSite();
    const { taskId, run } = await siteJob(site);
    const { clickId, approval } = await heldClick(taskId, run);
    await decide(approval, 'approve');
    await endQuietly(taskId);
    assert.equal((await clickOf(clickId)).status, 'dropped');
    assert.equal(ok(await api.get(`/api/approvals/${approval.id}`, owner)).status, 'approved');
    for (const headers of [{}, writer]) {
      const res = await api.request(
        'GET',
        `/api/approvals/${approval.id}`,
        TestUser.visitor,
        undefined,
        headers,
      );
      assert.equal(res.status, 403, res.text);
    }
  });
});

describe('승인 뒤 파일 올리기 (2026-11-30)', () => {
  const FILE = {
    output_id: '00000000-0000-7000-8000-0000000000f1',
    name: 'img1.png',
    size: 1234,
    mime: 'image/png',
  };

  test('파일 칸을 붙잡고 승인 → 러너가 그 파일과 함께 가져가 넣으면 같은 작업이 이어서 돈다', async () => {
    const site = await newSite();
    const { taskId, run } = await siteJob(site);
    const held = await hold(taskId, { name: '사진', files: [FILE] });
    assert.equal(held.ok, true, JSON.stringify(held.body));
    const asked = await tool(run, 'request_approval', {
      request_id: `upload-${held.body.click_id}`,
      action: 'browser.site.publish',
      target_kind: 'browser_click',
      target_id: held.body.click_id,
      target_version: held.body.version,
      note: '파일 올리기: 사진 칸에 img1.png',
    });
    assert.equal(asked.ok, true, JSON.stringify(asked.body));
    const clickId = String(held.body.click_id);
    const card = await clickOf(clickId);
    assert.deepEqual(card.files, [
      { outputId: FILE.output_id, name: FILE.name, size: FILE.size, mime: FILE.mime },
    ]);
    const approval = ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner));
    await decide(approval, 'approve');
    const next = await tool(runner, 'browser_click_next');
    const click = next.body.click as Json;
    assert.deepEqual(click.files, [FILE], '넣을 러너는 파일 목록을 받는다');
    const saved = await tool(runner, 'browser_click_save', {
      id: click.id,
      version: click.version,
      outcome: 'clicked',
      after_url: 'https://blog.example/write?draft=1',
      image: JPEG,
    });
    assert.equal(saved.ok, true, JSON.stringify(saved.body));
    await drain();
    const resumed = await taskOf(taskId);
    assert.equal(resumed.status, 'queued', '넣었으면 같은 일이 다시 대기열로 (끝나지 않는다)');
    const again = await leased(String(resumed.title));
    assert.equal((again.task as Json).id, taskId);
    const plan = await tool(runner, 'browser_job', { task_id: taskId });
    assert.deepEqual(plan.body.uploaded, {
      click_id: clickId,
      page_url: 'https://blog.example/write?draft=1',
      tab_id: 'A'.repeat(32),
      field: '사진',
      files: ['img1.png'],
    });
  });

  test('넣지 못했으면(changed) 작업은 실패로 끝난다', async () => {
    const site = await newSite();
    const { taskId, run } = await siteJob(site);
    const held = await hold(taskId, { name: '사진', files: [FILE] });
    const asked = await tool(run, 'request_approval', {
      note: '시험의 까닭',
      request_id: `upload-${held.body.click_id}`,
      action: 'browser.site.publish',
      target_kind: 'browser_click',
      target_id: held.body.click_id,
      target_version: held.body.version,
    });
    await decide(ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner)), 'approve');
    const click = (await tool(runner, 'browser_click_next')).body.click as Json;
    await tool(runner, 'browser_click_save', {
      id: click.id,
      version: click.version,
      outcome: 'changed',
      reason: '파일 칸이 달라요',
    });
    await drain();
    const task = await taskOf(taskId);
    assert.equal(task.status, 'failed');
    assert.match(String(task.error ?? JSON.stringify(task)), /파일을 넣지/);
  });

  test('러너는 같은 대화(같은 작업 나무)의 결과물만 받는다: 관리자가 따로 올린 파일 · 다른 일의 결과물은 거절', async () => {
    const site = await newSite();
    const { taskId } = await siteJob(site);
    const bytes = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from('png'),
    ]);
    const sha = createHash('sha256').update(bytes).digest('hex');
    const ticket = await tool(runner, 'begin_upload', {
      task_id: taskId,
      name: 'img1.png',
      size: bytes.length,
      sha256: sha,
    });
    assert.equal(ticket.ok, true, JSON.stringify(ticket.body));
    const put = await fetch(`${api.baseUrl}${ticket.body.upload_path}`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        'x-moida-upload': String(ticket.body.token),
      },
      body: bytes,
    });
    assert.equal(put.status, 200, await put.clone().text());
    const made = String(((await put.json()) as Json).id);
    const same = await tool(runner, 'begin_download', { task_id: taskId, output_id: made });
    assert.equal(same.ok, true, JSON.stringify(same.body));
    assert.equal(same.body.mime, 'image/png');

    const own = await fetch(`${api.baseUrl}/api/outputs/files?name=own.png`, {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        cookie: `moida_session=${owner.cookies.moida_session}`,
      },
      body: bytes,
    });
    assert.equal(own.status, 201, await own.clone().text());
    const ownId = String(((await own.json()) as Json).id);
    const refused = await tool(runner, 'begin_download', { task_id: taskId, output_id: ownId });
    assert.equal(refused.ok, false, '참조로 넣지 않은 관리자 파일');
    const { taskId: otherTask } = await siteJob(site);
    const otherRefused = await tool(runner, 'begin_download', {
      task_id: otherTask,
      output_id: made,
    });
    assert.equal(otherRefused.ok, false, '다른 일(다른 나무)의 결과물');
  });

  test('파일 목록의 모양 · 형식 · 개수 · 크기는 서버도 본다', async () => {
    const site = await newSite();
    const { taskId } = await siteJob(site);
    const bad = [
      [],
      [{ ...FILE, mime: 'application/zip' }],
      [{ ...FILE, size: 20 * 1024 * 1024 + 1 }],
      [{ ...FILE, output_id: 'not-uuid' }],
      Array.from({ length: 11 }, () => FILE),
    ];
    for (const files of bad) {
      const res = await hold(taskId, { name: '사진', files });
      assert.equal(res.ok, false, JSON.stringify(files).slice(0, 80));
    }
  });
});

describe('누르기 계획: 일 하나에 승인 한 번 (F2, 2026-11-21)', () => {
  const press = (token: string, more: Json = {}) =>
    tool(token, 'browser_press', {
      page_url: 'https://blog.example/place/1',
      role: 'button',
      name: '저장',
      ...more,
    });

  test('계획 붙잡기 → 한 번 승인 → 같은 일이 다시 돌고, AI가 요청한 버튼을 러너가 누른다. 횟수 · 사이트는 서버가 지킨다', async () => {
    const site = await newSite();
    const { taskId, run } = await siteJob(site);
    const early = await press(run);
    assert.equal(early.ok, false);
    assert.match(JSON.stringify(early.body), /승인된 누르기 계획이 없어요/);
    const away = await tool(runner, 'browser_click_plan', {
      task_id: taskId,
      page_url: 'https://evil.example/x',
      summary: '저장',
      count: 2,
    });
    assert.equal(away.ok, false, '허용 출처 밖');
    const held = await tool(runner, 'browser_click_plan', {
      task_id: taskId,
      page_url: 'https://blog.example/place/1',
      summary: '목록에 2곳 저장',
      count: 2,
    });
    assert.equal(held.ok, true, JSON.stringify(held.body));
    const asked = await tool(run, 'request_approval', {
      request_id: `plan-${held.body.plan_id}`,
      action: 'browser.site.publish',
      target_kind: 'browser_click_plan',
      target_id: held.body.plan_id,
      target_version: held.body.version,
      note: '누르기 계획: 목록에 2곳 저장 (2번)',
    });
    assert.equal(asked.ok, true, JSON.stringify(asked.body));
    assert.equal((await taskOf(taskId)).status, 'waiting');
    await decide(ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner)), 'approve');
    const resumed = await taskOf(taskId);
    assert.equal(resumed.status, 'queued', '승인하면 같은 일이 다시 대기열로');

    const again = await leased(String(resumed.title));
    assert.equal((again.task as Json).id, taskId);
    const next = String(again.run_token);
    const job = await tool(runner, 'browser_job', { task_id: taskId });
    assert.deepEqual(job.body.click_plan, {
      id: held.body.plan_id,
      summary: '목록에 2곳 저장',
      max_clicks: 2,
      used: 0,
      left: 2,
    });
    const elsewhere = await press(next, { page_url: 'https://evil.example/place/1' });
    assert.match(JSON.stringify(elsewhere.body), /계획한 사이트/);

    const first = await press(next, { note: '1/2 저장' });
    assert.equal(first.ok, true, JSON.stringify(first.body));
    assert.deepEqual([first.body.status, first.body.left], ['requested', 2]);
    const busy = await press(next);
    assert.match(JSON.stringify(busy.body), /앞 누르기가 끝난 뒤에/);
    assert.equal(
      (await tool(other, 'browser_press_next', { task_id: taskId })).ok,
      false,
      '쥐지 않은 러너',
    );
    const one = (await tool(runner, 'browser_press_next', { task_id: taskId })).body.click as Json;
    assert.deepEqual(
      [one.id, one.role, one.name, one.nth, one.note],
      [first.body.click_id, 'button', '저장', 0, '1/2 저장'],
    );
    const clicked = await tool(runner, 'browser_press_save', {
      task_id: taskId,
      click_id: one.id,
      version: one.version,
      outcome: 'clicked',
      after_url: 'https://blog.example/place/1?saved=1',
      tab_id: 'A'.repeat(32),
      box: { x: 1, y: 2, width: 3, height: 4 },
      fingerprint: FINGERPRINT,
      before_image: JPEG,
      after_image: JPEG,
    });
    assert.equal(clicked.ok, true, JSON.stringify(clicked.body));
    const seen = await tool(next, 'browser_press_result', {
      click_id: first.body.click_id,
      wait_seconds: 0,
    });
    assert.deepEqual([seen.body.status, seen.body.left], ['clicked', 1]);
    const detail = await clickOf(String(first.body.click_id));
    assert.deepEqual(
      [detail.status, detail.beforeImage, detail.afterImage],
      ['clicked', JPEG, JPEG],
    );

    const second = await press(next, { page_url: 'https://blog.example/place/2' });
    const two = (await tool(runner, 'browser_press_next', { task_id: taskId })).body.click as Json;
    const missed = await tool(runner, 'browser_press_save', {
      task_id: taskId,
      click_id: two.id,
      version: two.version,
      outcome: 'changed',
      reason: '버튼이 없어요: button "저장"',
    });
    assert.equal(missed.ok, true, JSON.stringify(missed.body));
    const late = await tool(next, 'browser_press_result', { click_id: second.body.click_id });
    assert.deepEqual(
      [late.body.status, late.body.reason, late.body.left],
      ['changed', '버튼이 없어요: button "저장"', 0],
      '가져갈 때 세므로 누르지 못한 것도 센다',
    );
    const over = await press(next);
    assert.match(JSON.stringify(over.body), /계획한 2번을 다 눌렀어요/);

    const submitted = await tool(runner, 'submit_result', {
      task_id: taskId,
      request_id: randomUUID(),
      status: 'done',
      result: { summary: '1곳 저장, 1곳은 버튼이 없음' },
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted.body));
    await drain();
    const [row] = await api.service(Database).sql`
      SELECT status, used FROM browser_tabs.click_plans WHERE id = ${String(held.body.plan_id)}`;
    assert.deepEqual([row?.status, row?.used], ['closed', 2], '작업이 끝나면 계획을 닫는다');
  });

  test('승인한 계획으로 실제로 누른 일에서 쓰기 API가 기록되면 바로 쓰기 도구 제안이 열린다 (되풀이를 기다리지 않음)', async () => {
    const site = await newSite();
    const { taskId, run } = await siteJob(site);
    const held = await tool(runner, 'browser_click_plan', {
      task_id: taskId,
      page_url: 'https://blog.example/place/1',
      summary: '장소 1곳 저장',
      count: 1,
    });
    const asked = await tool(run, 'request_approval', {
      request_id: `plan-${held.body.plan_id}`,
      action: 'browser.site.publish',
      target_kind: 'browser_click_plan',
      target_id: held.body.plan_id,
      target_version: held.body.version,
      note: '누르기 계획',
    });
    await decide(ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner)), 'approve');
    const again = await leased(String((await taskOf(taskId)).title));
    const next = String(again.run_token);
    await tool(runner, 'browser_job', { task_id: taskId });
    const requests = [
      { method: 'POST', origin: 'https://blog.example', path: '/api/places/{n}/save', status: 201 },
      { method: 'GET', origin: 'https://blog.example', path: '/api/places', status: 200 },
      { method: 'POST', origin: 'https://blog.example', path: '/api/log', status: 500 },
    ];
    // 아직 누르지 않았으면 제안하지 않는다 (쓰기 API가 기록돼도)
    const before = await tool(runner, 'browser_requests_save', { task_id: taskId, requests });
    assert.equal(before.body.suggested, false, JSON.stringify(before.body));

    await press(next);
    const one = (await tool(runner, 'browser_press_next', { task_id: taskId })).body.click as Json;
    const clicked = await tool(runner, 'browser_press_save', {
      task_id: taskId,
      click_id: one.id,
      version: one.version,
      outcome: 'clicked',
      after_url: 'https://blog.example/place/1?saved=1',
      tab_id: 'A'.repeat(32),
      box: { x: 1, y: 2, width: 3, height: 4 },
      fingerprint: FINGERPRINT,
      before_image: JPEG,
      after_image: JPEG,
    });
    assert.equal(clicked.ok, true, JSON.stringify(clicked.body));
    const after = await tool(runner, 'browser_requests_save', { task_id: taskId, requests });
    assert.equal(after.body.suggested, true, JSON.stringify(after.body));
    const { suggestions } = ok(await api.get(`${BASE}/suggestions`, owner)) as {
      suggestions: Json[];
    };
    const mine = suggestions.find((s) => s.siteId === site.id) as Json;
    assert.equal(mine.count, 1, '되풀이 셋을 기다리지 않는다');
    assert.equal(
      mine.note,
      '승인한 누르기 계획 "장소 1곳 저장"에서 기록한 쓰기 API: POST /api/places/{n}/save',
    );
    assert.match(String(mine.sample), /글을 채워 주세요/);
    const twice = await tool(runner, 'browser_requests_save', { task_id: taskId, requests });
    assert.equal(twice.body.suggested, false, '사이트 · 열쇠마다 하나');
    const listed = ok(await api.get(`${BASE}/suggestions`, owner)) as { suggestions: Json[] };
    assert.equal(listed.suggestions.filter((s) => s.siteId === site.id).length, 1);
  });

  test('계획 결재의 수정 요청 · 반려는 계획을 닫고, 다시 빌린 일은 계획 없이 돈다', async () => {
    const { taskId, run } = await siteJob(await newSite());
    const held = await tool(runner, 'browser_click_plan', {
      task_id: taskId,
      page_url: 'https://blog.example/write',
      summary: '글 3개 올리기',
      count: 3,
    });
    const asked = await tool(run, 'request_approval', {
      request_id: `plan-${held.body.plan_id}`,
      action: 'browser.site.publish',
      target_kind: 'browser_click_plan',
      target_id: held.body.plan_id,
      target_version: held.body.version,
      note: '누르기 계획',
    });
    await decide(
      ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner)),
      'revise',
      '두 개만',
    );
    const back = await taskOf(taskId);
    assert.equal(back.status, 'queued');
    await leased(String(back.title));
    const job = await tool(runner, 'browser_job', { task_id: taskId });
    assert.equal(job.ok, true, JSON.stringify(job.body));
    assert.equal(job.body.click_plan, null);
    assert.equal((job.body.site as Json).origins !== undefined, true, '계획의 사이트로 돈다');
    const [row] = await api.service(Database).sql`
      SELECT status FROM browser_tabs.click_plans WHERE id = ${String(held.body.plan_id)}`;
    assert.equal(row?.status, 'dropped');
  });
});

describe('브라우저 에이전트: 로그인 필요', () => {
  test('로그인 화면 → 사이트에 표시 · 화면 → 결재 → "로그인했어요"(수정 요청)면 표시를 비우고 같은 작업이 이어진다', async () => {
    const site = await newSite();
    const { taskId, run } = await siteJob(site);
    const noticed = await tool(runner, 'browser_login_needed', {
      task_id: taskId,
      page_url: 'https://accounts.example/login',
      page_title: '로그인',
      image: JPEG,
    });
    assert.deepEqual(noticed.body, {
      site_id: site.id,
      site_version: site.version,
      site_name: SITE.name,
      login_card: false,
    });
    const sites = (ok(await api.get(`${BASE}/sites`, owner)).sites as Json[]).find(
      (s) => s.id === site.id,
    ) as Json;
    assert.notEqual(sites.loginNeededAt, null);
    assert.equal(sites.version, site.version, '판은 올리지 않는다');
    const plan = await tool(runner, 'browser_job', { task_id: taskId });
    assert.equal(plan.body.login_needed, true);

    const asked = await tool(run, 'request_approval', {
      request_id: `login-${taskId}`,
      action: 'browser.site.login',
      target_kind: 'browser_site',
      target_id: site.id,
      target_version: site.version,
      note: '로그인 필요: 시험 블로그',
    });
    assert.equal(asked.ok, true, JSON.stringify(asked.body));
    const approval = ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner));
    await decide(approval, 'revise', '로그인했어요');
    const after = (ok(await api.get(`${BASE}/sites`, owner)).sites as Json[]).find(
      (s) => s.id === site.id,
    ) as Json;
    assert.equal(after.loginNeededAt, null);
    const task = await taskOf(taskId);
    assert.equal(task.status, 'queued', '위임 사슬을 끊지 않고 같은 작업이 이어진다');
    const { shots } = ok(await api.get(`${BASE}/shots?taskId=${taskId}`, owner)) as {
      shots: Json[];
    };
    assert.deepEqual(
      shots.map((s) => [s.kind, s.url]),
      [['login', 'https://accounts.example/login']],
    );
  });

  test('로그인 결재를 승인하면 쓰지 않는 길이라 실패로 끝난다. 반려하면 작업이 취소된다', async () => {
    const site = await newSite();
    for (const [decision, status] of [
      ['approve', 'failed'],
      ['reject', 'cancelled'],
    ] as const) {
      const { taskId, run } = await siteJob(site);
      const asked = await tool(run, 'request_approval', {
        note: '시험의 까닭',
        request_id: `login-${taskId}`,
        action: 'browser.site.login',
        target_kind: 'browser_site',
        target_id: site.id,
        target_version: site.version,
      });
      await decide(ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner)), decision);
      const task = await taskOf(taskId);
      assert.equal(task.status, status, decision);
      if (decision === 'approve') assert.match(String((task.result as Json).error), /로그인했어요/);
    }
  });
});

describe('막힌 출처 더하기 (2026-11-29)', () => {
  const CDN = 'https://static.blog-cdn.example';
  const siteRow = async (id: unknown): Promise<Json> =>
    (ok(await api.get(`${BASE}/sites`, owner)).sites as Json[]).find((s) => s.id === id) as Json;
  const needed = (token: string, taskId: string, origins: unknown, more: Json = {}) =>
    tool(token, 'browser_origins_needed', {
      task_id: taskId,
      page_url: 'https://blog.example/tags/cafe',
      origins,
      ...more,
    });
  /** 러너가 출처를 적고 작업 토큰으로 결재를 올린다 */
  async function asked(site: Json): Promise<{ taskId: string; approval: Json }> {
    const { taskId, run } = await siteJob(site);
    const noted = await needed(runner, taskId, [`${CDN}/`, 'https://blog.example']);
    assert.equal(noted.ok, true, JSON.stringify(noted.body));
    assert.deepEqual(noted.body, {
      site_id: site.id,
      site_version: site.version,
      site_name: SITE.name,
      origins: [CDN],
    });
    const raised = await tool(run, 'request_approval', {
      request_id: `origins-${taskId}`,
      action: 'browser.site.origins',
      target_kind: 'browser_site',
      target_id: site.id,
      target_version: site.version,
      note: `허용 출처 더하기: ${CDN}`,
    });
    assert.equal(raised.ok, true, JSON.stringify(raised.body));
    const approval = ok(await api.get(`/api/approvals/${raised.body.approval_id}`, owner));
    return { taskId, approval };
  }

  test('러너가 막힌 출처를 적고 결재 → 승인하면 허용 출처에 더하고 같은 작업이 이어진다', async () => {
    const site = await newSite();
    const { taskId, approval } = await asked(site);
    const waiting = await siteRow(site.id);
    assert.deepEqual(
      [waiting.askedOrigins, waiting.version],
      [[CDN], site.version],
      '요청은 판을 올리지 않는다',
    );
    assert.equal((await taskOf(taskId)).status, 'waiting');
    await decide(approval, 'approve');
    const after = await siteRow(site.id);
    assert.deepEqual(
      [after.origins, after.askedOrigins, after.version],
      [[...SITE.origins, CDN], [], Number(site.version) + 1],
    );
    const task = await taskOf(taskId);
    assert.equal(task.status, 'queued', '승인하면 같은 일이 다시 대기열로');
    await leased(String(task.title));
    const job = await tool(runner, 'browser_job', { task_id: taskId });
    assert.deepEqual((job.body.site as Json).origins, [...SITE.origins, CDN]);
  });

  test('반려하면 출처는 그대로 · 요청은 비우고 작업은 취소. 그사이 사이트를 고쳤으면 승인해도 더하지 않는다', async () => {
    const site = await newSite();
    const first = await asked(site);
    await decide(first.approval, 'reject');
    const rejected = await siteRow(site.id);
    assert.deepEqual([rejected.origins, rejected.askedOrigins], [SITE.origins, []]);
    assert.equal((await taskOf(first.taskId)).status, 'cancelled');

    const second = await asked(site);
    ok(
      await api.request('PATCH', `${BASE}/sites/${site.id}`, owner, {
        version: site.version,
        name: '이름만 바꿈',
      }),
    );
    await decide(second.approval, 'approve');
    const stale = await siteRow(site.id);
    assert.deepEqual(stale.origins, SITE.origins, '고친 사이트에는 더하지 않는다');
    const task = await taskOf(second.taskId);
    assert.equal(task.status, 'failed');
    assert.match(String((task.result as Json).error), /사이트가 바뀌어/);
  });

  test('와일드카드 출처(https://*.도메인)도 요청하고, 이미 와일드카드가 덮는 출처는 다시 묻지 않는다', async () => {
    const site = await newSite();
    const { taskId } = await siteJob(site);
    const wild = await needed(runner, taskId, ['https://*.cdn-img.example']);
    assert.equal(wild.ok, true, JSON.stringify(wild.body));
    assert.deepEqual((await siteRow(site.id)).askedOrigins, ['https://*.cdn-img.example']);
    const covered = ok(
      await api.request('POST', `${BASE}/sites`, owner, {
        ...SITE,
        origins: ['https://blog.example', 'https://*.cdn-img.example'],
      }),
    );
    const job = await siteJob(covered);
    const again = await needed(runner, job.taskId, ['https://a1.cdn-img.example']);
    assert.equal(again.ok, false);
    assert.match(JSON.stringify(again.body), /이미 허용한 출처/);
  });

  test('같은 회사의 다른 하위 도메인으로 가다 막힌 이동은 허용 밖 페이지여도 받는다 (2026-11-30)', async () => {
    const site = await newSite();
    const { taskId } = await siteJob(site);
    const moved = await needed(
      runner,
      taskId,
      ['https://*.blog.example', 'https://*.cdn-img.example'],
      {
        page_url: 'https://map.blog.example/p/search',
      },
    );
    assert.equal(moved.ok, true, JSON.stringify(moved.body));
    assert.deepEqual((await siteRow(site.id)).askedOrigins, [
      'https://*.blog.example',
      'https://*.cdn-img.example',
    ]);
    const away = await needed(runner, taskId, ['https://evil.example'], {
      page_url: 'https://blog.example.evil.example/x',
    });
    assert.equal(away.ok, false, '다른 회사 도메인의 페이지는 받지 않는다');
    assert.match(JSON.stringify(away.body), /다른 도메인 페이지/);
  });

  test('쥐지 않은 러너 · 허용 출처 밖의 페이지 · 이미 허용 · 틀린 모양 · 10개 넘음은 받지 않는다', async () => {
    const site = await newSite();
    const { taskId } = await siteJob(site);
    const refused = async (token: string, origins: unknown, more: Json = {}) => {
      const res = await needed(token, taskId, origins, more);
      assert.equal(res.ok, false, JSON.stringify(res.body));
      return JSON.stringify(res.body);
    };
    await refused(other, [CDN]);
    assert.match(
      await refused(runner, [CDN], { page_url: 'https://evil.example/x' }),
      /허용 출처 밖/,
    );
    assert.match(await refused(runner, ['https://blog.example']), /이미 허용한 출처/);
    assert.match(await refused(runner, ['https://cdn.example/path']), /https:\/\/호스트/);
    assert.match(await refused(runner, ['https://*.github.io']), /여러 사람이 쓰는/);
    await refused(runner, []);
    const many = ok(
      await api.request('POST', `${BASE}/sites`, owner, {
        ...SITE,
        origins: Array.from({ length: 9 }, (_, i) =>
          i === 0 ? 'https://blog.example' : `https://c${i}.example`,
        ),
      }),
    );
    const full = await siteJob(many);
    const over = await needed(runner, full.taskId, ['https://x1.example', 'https://x2.example']);
    assert.equal(over.ok, false);
    assert.match(JSON.stringify(over.body), /10개까지/);
    assert.deepEqual((await siteRow(many.id)).askedOrigins, []);
  });
});

/** 러너가 확인한 로그인 칸 (값 없음) */
const FORM = {
  fields: [
    { kind: 'id', role: 'textbox', name: '아이디' },
    { kind: 'password', role: 'textbox', name: '비밀번호' },
  ],
  submit: { role: 'button', name: '로그인' },
};
/** 테스트용 비밀번호 (카드 · DB · 실행 기록에 남지 않는지 본다) */
const PASSWORD = `pw-${randomUUID()}`;

describe('로그인 카드 (2026-11-19)', () => {
  const card = async (siteId: unknown) => ok(await api.get(`${BASE}/sites/${siteId}/login`, owner));

  test('믿는 출처(등록한 사이트)면 칸이 뜨고, 넣은 값은 그 화면을 연 러너가 한 번만 꺼내 간다. 결과는 카드가 본다', async () => {
    const site = await newSite();
    const { taskId } = await siteJob(site);
    const noticed = await tool(runner, 'browser_login_needed', {
      task_id: taskId,
      page_url: 'https://login.blog.example/signin',
      form: FORM,
    });
    assert.equal(noticed.body.login_card, true, '같은 도메인의 로그인 주소');
    const shown = await card(site.id);
    assert.deepEqual(
      [shown.origin, shown.fields, shown.trusted, shown.attempt],
      ['https://login.blog.example', [{ kind: 'id' }, { kind: 'password' }], true, null],
    );
    // 보는 사람별: 방문자 · write 기기는 카드를 읽지도 넣지도 못한다
    for (const headers of [{}, writer]) {
      const read = await api.request(
        'GET',
        `${BASE}/sites/${site.id}/login`,
        TestUser.visitor,
        undefined,
        headers,
      );
      assert.equal(read.status, 403, read.text);
      const values = { values: { id: 'x', password: 'y' } };
      const sent = await api.request(
        'POST',
        `${BASE}/sites/${site.id}/login`,
        TestUser.visitor,
        values,
        headers,
      );
      assert.equal(sent.status, 403, sent.text);
    }
    const missing = await api.request('POST', `${BASE}/sites/${site.id}/login`, owner, {
      values: { id: 'me' },
    });
    assert.equal(missing.status, 422, missing.text);
    assert.equal((await tool(runner, 'browser_login_next')).body.login, null, '넣기 전');

    const sent = ok(
      await api.request('POST', `${BASE}/sites/${site.id}/login`, owner, {
        values: { id: 'me', password: PASSWORD },
      }),
    );
    assert.equal((sent.attempt as Json).status, 'sent');
    assert.doesNotMatch(
      JSON.stringify(sent) + JSON.stringify(await card(site.id)),
      new RegExp(PASSWORD),
    );
    assert.equal(
      (await tool(other, 'browser_login_next')).body.login,
      null,
      '다른 러너는 못 꺼낸다',
    );
    const next = (await tool(runner, 'browser_login_next')).body.login as Json;
    assert.deepEqual(
      [next.site_id, next.page_url, (next.fields as Json[]).map((f) => [f.kind, f.name, f.value])],
      [
        site.id,
        'https://login.blog.example/signin',
        [
          ['id', '아이디', 'me'],
          ['password', '비밀번호', PASSWORD],
        ],
      ],
    );
    assert.deepEqual(next.submit, FORM.submit);
    assert.equal((await tool(runner, 'browser_login_next')).body.login, null, '한 번만');
    assert.equal(((await card(site.id)).attempt as Json).status, 'filling');

    const stranger = await tool(other, 'browser_login_save', {
      site_id: site.id,
      outcome: 'submitted',
    });
    assert.equal(stranger.ok, false, '꺼내 간 러너만 결과를 남긴다');
    const saved = await tool(runner, 'browser_login_save', {
      site_id: site.id,
      outcome: 'submitted',
      after_url: 'https://blog.example/write',
      image: JPEG,
    });
    assert.equal(saved.ok, true, JSON.stringify(saved.body));
    const done = (await card(site.id)).attempt as Json;
    assert.deepEqual(
      [done.status, done.afterUrl, done.image],
      ['submitted', 'https://blog.example/write', JPEG],
    );
    // 값은 DB 어디에도 남지 않는다 (사이트의 칸 · 실행 기록 · 결재)
    const db = api.service(Database);
    const [found] = await db.sql<{ n: number }[]>`
      SELECT (SELECT count(*) FROM browser_tabs.sites WHERE login_form::text LIKE ${`%${PASSWORD}%`})
        + (SELECT count(*) FROM task.task_events WHERE body LIKE ${`%${PASSWORD}%`})
        + (SELECT count(*) FROM task.approvals WHERE coalesce(note, '') LIKE ${`%${PASSWORD}%`}) AS n`;
    assert.equal(Number(found?.n), 0);
  });

  test('간편 로그인 (2026-11-26): 단추 누르기 → 그 회사 화면의 칸 → 넣기. 회사의 화면은 고정 목록의 https 주소만', async () => {
    const site = await newSite();
    const { taskId } = await siteJob(site);
    const kakao = { provider: 'kakao', role: 'button', name: '카카오 로그인' };
    const noticed = await tool(runner, 'browser_login_needed', {
      task_id: taskId,
      page_url: 'https://login.blog.example/signin',
      form: { social: [kakao] },
    });
    assert.equal(noticed.body.login_card, true, JSON.stringify(noticed.body));
    const shown = await card(site.id);
    assert.deepEqual([shown.fields, shown.social], [[], [{ provider: 'kakao' }]]);
    const post = (body: object) =>
      api.request('POST', `${BASE}/sites/${site.id}/login`, owner, body);
    assert.equal((await post({ social: 'naver' })).status, 422, '사이트에 없는 회사');
    assert.equal((await post({ values: { id: 'me', password: 'x' } })).status, 422, '칸이 없다');
    assert.equal(
      (await post({ step: 'provider', values: { id: 'me', password: 'x' } })).status,
      422,
      '열린 회사 화면이 없다',
    );

    ok(await post({ social: 'kakao' }));
    const press = (await tool(runner, 'browser_login_next')).body.login as Json;
    assert.deepEqual(
      [press.kind, press.page_url, press.social, press.fields],
      ['social', 'https://login.blog.example/signin', kakao, undefined],
    );
    const providerForm = {
      provider: 'kakao',
      page_url: 'https://accounts.kakao.com/login?continue=x',
      fields: [
        { kind: 'id', role: 'textbox', name: '계정' },
        { kind: 'password', role: 'textbox', name: '비밀번호' },
      ],
      submit: { role: 'button', name: '로그인' },
    };
    const phishing = await tool(runner, 'browser_login_save', {
      site_id: site.id,
      outcome: 'opened',
      provider_form: { ...providerForm, page_url: 'https://accounts.kakao.com.evil.example/' },
    });
    assert.equal(phishing.ok, false, '고정 목록의 호스트가 아니면 받지 않는다');
    const opened = await tool(runner, 'browser_login_save', {
      site_id: site.id,
      outcome: 'opened',
      after_url: providerForm.page_url,
      image: JPEG,
      provider_form: providerForm,
    });
    assert.equal(opened.ok, true, JSON.stringify(opened.body));
    const attempt = (await card(site.id)).attempt as Json;
    assert.deepEqual(
      [attempt.status, attempt.provider],
      [
        'opened',
        {
          provider: 'kakao',
          origin: 'https://accounts.kakao.com',
          fields: [{ kind: 'id' }, { kind: 'password' }],
        },
      ],
    );

    ok(await post({ step: 'provider', values: { id: 'me@kakao', password: PASSWORD } }));
    const fill = (await tool(runner, 'browser_login_next')).body.login as Json;
    assert.deepEqual(
      [fill.kind, fill.page_url, (fill.fields as Json[]).map((f) => [f.kind, f.name, f.value])],
      [
        'provider',
        providerForm.page_url,
        [
          ['id', '계정', 'me@kakao'],
          ['password', '비밀번호', PASSWORD],
        ],
      ],
    );
    const submitted = await tool(runner, 'browser_login_save', {
      site_id: site.id,
      outcome: 'submitted',
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted.body));
    assert.equal(((await card(site.id)).attempt as Json).status, 'submitted');
    assert.doesNotMatch(JSON.stringify(await card(site.id)), new RegExp(PASSWORD));
  });

  test('믿지 않는 출처면 칸이 뜨지 않는다: 다른 도메인 · 저절로 만든 사이트. 관리자의 지시에 그 도메인이 있거나 "로그인했어요" 뒤에는 뜬다', async () => {
    const site = await newSite();
    const { taskId } = await siteJob(site);
    const elsewhere = await tool(runner, 'browser_login_needed', {
      task_id: taskId,
      page_url: 'https://blog-example-login.example/signin',
      form: FORM,
    });
    assert.equal(elsewhere.body.login_card, false, '사이트와 다른 도메인');
    assert.equal((await card(site.id)).fields, null);
    const refused = await api.request('POST', `${BASE}/sites/${site.id}/login`, owner, {
      values: { id: 'me', password: PASSWORD },
    });
    assert.equal(refused.status, 422, refused.text);

    // 저절로 만든 사이트 (B3 "이 화면에서 해 줘"의 screen/site, 둘러보기는 2026-12-06 B4에 없앴다)
    const host = `mall-${randomUUID().slice(0, 6)}.co.kr`;
    const page = `https://www.${host}/member/login`;
    const auto = ok(
      await api.request('POST', `${BASE}/screen/site`, owner, { tab: 'B'.repeat(32), url: page }),
    ) as Json;
    const autoSite = (ok(await api.get(`${BASE}/sites`, owner)).sites as Json[]).find(
      (x) => x.id === auto.siteId,
    ) as Json;
    // 사이트 일의 제목에 사이트 이름이 붙으니, 도메인이 지시에 없는 경우를 보려고 이름을 바꿔 둔다
    await api.service(Database).sql`
      UPDATE browser_tabs.sites SET name = '쇼핑몰' WHERE id = ${String(autoSite.id)}`;
    const ask = async (instruction: string) => {
      const mark = randomUUID().slice(0, 8);
      ok(
        await api.request('POST', `${BASE}/sites/${autoSite.id}/tasks`, owner, {
          requestId: randomUUID(),
          instruction: `${instruction} ${mark}`,
          agentId,
        }),
      );
      await drain();
      return { job: await leased(mark), mark };
    };
    const quiet = await ask('주문 내역을 정리해 주세요');
    const unknown = await tool(runner, 'browser_login_needed', {
      task_id: (quiet.job.task as Json).id,
      page_url: page,
      form: FORM,
    });
    assert.equal(unknown.body.site_id, autoSite.id);
    assert.equal(unknown.body.login_card, false, '저절로 만든 사이트 · 지시에 없는 도메인');
    assert.equal((await card(unknown.body.site_id)).trusted, false);

    const named = await ask(`${host}에서 주문 내역을 정리해 주세요`);
    const mentioned = await tool(runner, 'browser_login_needed', {
      task_id: (named.job.task as Json).id,
      page_url: page,
      form: FORM,
    });
    assert.equal(mentioned.body.site_id, unknown.body.site_id);
    assert.equal(mentioned.body.login_card, true, '관리자의 지시에 적힌 도메인 (등록 단위)');

    // 화면에서 로그인하고 "로그인했어요" → 그 사이트를 믿는다
    const asked = await tool(String(quiet.job.run_token), 'request_approval', {
      note: '시험의 까닭',
      request_id: `login-${(quiet.job.task as Json).id}`,
      action: 'browser.site.login',
      target_kind: 'browser_site',
      target_id: unknown.body.site_id,
      target_version: unknown.body.site_version,
    });
    await decide(
      ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner)),
      'revise',
      '로그인했어요',
    );
    await drain();
    assert.equal((await card(unknown.body.site_id)).trusted, true);
  });

  test('틀린 모양의 칸은 받지 않는다 (같은 종류 둘 · 모르는 종류)', async () => {
    const site = await newSite();
    const { taskId } = await siteJob(site);
    for (const form of [
      { ...FORM, fields: [FORM.fields[0], FORM.fields[0]] },
      { ...FORM, fields: [{ kind: 'card', role: 'textbox', name: '카드 번호' }] },
      { ...FORM, fields: [] },
    ]) {
      const res = await tool(runner, 'browser_login_needed', {
        task_id: taskId,
        page_url: 'https://blog.example/login',
        form,
      });
      assert.equal(res.ok, false, JSON.stringify(form));
    }
  });
});

describe('API 기록 → API 사이트 도구 (B2 · B3, 2026-11-19)', () => {
  const call = (method: string, origin: string, path: string, response?: object) => ({
    method,
    origin,
    path,
    query: ['page'],
    status: 200,
    content_type: 'application/json',
    ...(response ? { response: JSON.stringify(response) } : {}),
  });

  test('사이트 일의 요청 모양을 남기고(허용 출처만), 처음 읽을 만한 API가 생기면 API 도구를 한 번 굳히기 시작한다', async () => {
    const site = await newSite();
    const { taskId } = await siteJob(site);
    const saved = await tool(runner, 'browser_requests_save', {
      task_id: taskId,
      requests: [
        call('GET', 'https://blog.example', '/api/posts', {
          items: [{ id: 'number', title: 'string' }],
        }),
        call('POST', 'https://blog.example', '/api/posts/{n}/like'),
        call('GET', 'https://tracker.example', '/collect', { ok: 'boolean' }),
      ],
    });
    assert.equal(saved.ok, true, JSON.stringify(saved.body));
    assert.deepEqual(saved.body, { saved: 2, building: true, suggested: false });
    const db = api.service(Database);
    const rows = await db.sql<{ method: string; path: string; seen: number }[]>`
      SELECT method, path, seen FROM browser_tabs.endpoints WHERE site_id = ${String(site.id)} ORDER BY method`;
    assert.deepEqual(
      rows.map((r) => [r.method, r.path, r.seen]),
      [
        ['GET', '/api/posts', 1],
        ['POST', '/api/posts/{n}/like', 1],
      ],
    );
    const { integrations } = ok(await api.get(`${BASE}/integrations`, owner)) as {
      integrations: Json[];
    };
    const made = integrations.find((i) => i.siteId === site.id) as Json;
    assert.deepEqual([made.name, made.status, made.mode], ['api_blog_example', 'building', 'read']);

    // 같은 사이트의 다음 일: 횟수만 오르고 다시 만들지 않는다
    const next = await siteJob(site);
    const again = await tool(runner, 'browser_requests_save', {
      task_id: next.taskId,
      requests: [call('GET', 'https://blog.example', '/api/posts', { items: [] })],
    });
    assert.deepEqual(again.body, { saved: 1, building: false, suggested: false });

    // 굳히는 일은 그 기록을 받는다 (화면 대신 site.api로 부를 재료). 다음 일을 빌릴 때 러너가 함께 빌렸다
    const [build] = await db.sql<{ id: string }[]>`
      SELECT id FROM task.tasks WHERE request_id = ${`browser-tabs:integration:api:${site.id}`}`;
    assert.ok(build, '굳히기 작업이 생긴다');
    const plan = await tool(runner, 'browser_job', { task_id: build.id });
    const endpoints = (plan.body.build as Json).endpoints as Json[];
    assert.equal(endpoints[0]?.url, 'https://blog.example/api/posts');
    assert.equal(endpoints[0]?.seen, 2);
    assert.deepEqual(endpoints[0]?.response, { items: [] });
  });

  test('쥐지 않은 러너는 남기지 못하고, JSON이 아닌 모양은 받지 않는다', async () => {
    const site = await newSite();
    const { taskId } = await siteJob(site);
    const stranger = await tool(other, 'browser_requests_save', { task_id: taskId, requests: [] });
    assert.equal(stranger.ok, false, '임대를 쥔 러너만');
    const broken = await tool(runner, 'browser_requests_save', {
      task_id: taskId,
      requests: [{ ...call('GET', 'https://blog.example', '/api/x'), response: '{not json' }],
    });
    assert.equal(broken.ok, false);
  });
});

describe('브라우저 일의 위임', () => {
  /** 대표 (O-2). 없으면 첫 대화를 열어 만든다 */
  async function leadId(): Promise<string> {
    const found = ok(await api.get('/api/agents/lead', owner)).lead as Json | null;
    if (found) return String(found.id);
    ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '대표를 만드는 첫 대화',
      }),
      201,
    );
    return String((ok(await api.get('/api/agents/lead', owner)).lead as Json).id);
  }
  /** 맡기는 쪽(agent)의 일을 러너가 빌린 작업 토큰, 맡을 에이전트, 사이트 */
  async function jobOf(agent: string): Promise<{ run: string; member: string; site: Json }> {
    const member = await newAgent('브라우저 에이전트');
    const mark = randomUUID().slice(0, 8);
    ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId: agent,
        title: `조사 ${mark}`,
        instruction: '가입 양식을 채워 주세요',
      }),
      201,
    );
    const job = await leased(mark);
    return { run: String(job.run_token), member, site: await newSite() };
  }
  const subtask = (member: string, site: Json | null) => ({
    request_id: randomUUID(),
    to_agent_id: member,
    kind: 'browse',
    title: site ? '양식 채우기' : '둘러보기',
    instruction: '이름 칸에 홍길동',
    ...(site
      ? { target_kind: 'browser_site', target_id: site.id, target_version: site.version }
      : {}),
  });

  test('대표는 비공개를 읽어도 에이전트에게 사이트 일을 맡긴다 (2026-11-21). 사이트는 browser_sites로 고르고, 대상이 없으면 거절 (B4)', async () => {
    const { run, member, site } = await jobOf(await leadId());
    const sites = await tool(run, 'browser_sites');
    assert.ok(
      (sites.body.sites as Json[]).some((s) => s.id === site.id && s.start_url === SITE.startUrl),
    );
    const roaming = await tool(run, 'delegate_task', {
      subtasks: [subtask(member, site), subtask(member, null)],
    });
    assert.deepEqual([roaming.ok, roaming.body.code], [false, 'rule_violation']);
    assert.match(String(roaming.body.message), /browse 일은 사이트가 있어야 해요/);
    const done = await tool(run, 'delegate_task', { subtasks: [subtask(member, site)] });
    assert.equal(done.ok, true, JSON.stringify(done.body));
    const [siteJob] = (await Promise.all(
      (done.body.subtasks as Json[]).map((s) => taskOf(String(s.task_id))),
    )) as [Json];
    const target = siteJob.target as Json;
    assert.deepEqual([siteJob.kind, target.kind, target.id], ['browse', 'browser_site', site.id]);
  });

  test('처음 가는 사이트는 browser_sites { open }으로 등록 없이 열고 맡긴다 (2026-12-07 예약 · 웹 작업): 같은 출처는 한 번만, https 공개 주소만', async () => {
    const { run, member } = await jobOf(await leadId());
    const host = `book-${randomUUID().slice(0, 8)}.example`;
    const opened = await tool(run, 'browser_sites', { open: `https://${host}/shop/123?date=1208` });
    assert.equal(opened.ok, true, JSON.stringify(opened.body));
    const id = String(opened.body.opened_site_id);
    const made = (opened.body.sites as Json[]).find((s) => s.id === id) as Json;
    assert.deepEqual(
      [made.start_url, made.origins],
      [`https://${host}/`, [`https://${host}`]],
      '허용 출처는 그 출처 하나, 경로 · 질의는 남기지 않는다',
    );
    const again = await tool(run, 'browser_sites', { open: `https://${host}/other` });
    assert.equal(again.body.opened_site_id, id, '같은 출처면 있던 사이트');
    const trusted = await api.service(Database).sql<{ trusted_at: Date | null }[]>`
      SELECT trusted_at FROM browser_tabs.sites WHERE id = ${id}`;
    assert.equal(trusted[0]?.trusted_at, null, '에이전트가 연 사이트는 믿는 출처가 아니다');
    for (const bad of [
      'http://plain.example/',
      'https://127.0.0.1/',
      'https://localhost/',
      'https://shop.example:8443/',
      '아무 말',
    ]) {
      const refused = await tool(run, 'browser_sites', { open: bad });
      assert.deepEqual([refused.ok, refused.body.code], [false, 'rule_violation'], bad);
    }
    const listed = await tool(run, 'browser_sites');
    assert.equal(listed.body.opened_site_id, null, '목록만 볼 때는 연 것 없음');
    const done = await tool(run, 'delegate_task', {
      subtasks: [subtask(member, made)],
    });
    assert.equal(done.ok, true, JSON.stringify(done.body));
  });

  test('사이트에 켜진 도구가 있으면 브라우저 위임을 거절한다 (위임 지킴이, 2026-11-21): 지시에 도구 이름을 적거나 도구를 써 봤으면 통과', async () => {
    const lead = await leadId();
    const db = api.service(Database);
    const toolOn = async (site: Json) => {
      const name = `api_guard_${randomUUID().slice(0, 6)}`;
      const [row] = await db.sql<{ id: string }[]>`
        INSERT INTO browser_tabs.integrations
          (space_id, site_id, name, title, description, hint, mode, status, live_seq)
        SELECT space_id, id, ${name}, '가격 읽기', '가격을 API로 읽는다', '', 'read', 'on', 1
        FROM browser_tabs.sites WHERE id = ${String(site.id)} RETURNING id`;
      return { name, id: String(row?.id) };
    };
    const first = await jobOf(lead);
    const made = await toolOn(first.site);
    const listed = (await tool(first.run, 'browser_sites')).body.sites as Json[];
    assert.deepEqual(
      (listed.find((s) => s.id === first.site.id) as Json).tools,
      [{ name: made.name, title: '가격 읽기', mode: 'read' }],
      '사이트 목록에 켜진 도구가 실린다',
    );
    const refused = await tool(first.run, 'delegate_task', {
      subtasks: [subtask(first.member, first.site)],
    });
    assert.equal(refused.ok, false, JSON.stringify(refused.body));
    assert.match(String(refused.body.message), new RegExp(`${made.name}.*site_run`));
    const named = await tool(first.run, 'delegate_task', {
      subtasks: [
        {
          ...subtask(first.member, first.site),
          instruction: `${made.name} 도구는 가격만 읽어 주소 바꾸기는 못 해요. 배송 주소를 바꿔 주세요`,
        },
      ],
    });
    assert.equal(named.ok, true, JSON.stringify(named.body));

    const second = await jobOf(lead);
    const tried = await toolOn(second.site);
    await db.sql`
      INSERT INTO browser_tabs.runs
        (space_id, integration_id, seq, agent_id, request_id, input, status, output, started_at, finished_at)
      SELECT space_id, id, 1, ${lead}, ${`guard-${randomUUID()}`}, '{}'::jsonb, 'done', '{}'::jsonb, now(), now()
      FROM browser_tabs.integrations WHERE id = ${tried.id}`;
    const after = await tool(second.run, 'delegate_task', {
      subtasks: [subtask(second.member, second.site)],
    });
    assert.equal(after.ok, true, JSON.stringify(after.body));
  });

  test('에이전트도 다른 에이전트에게 브라우저 일을 맡긴다 (2026-11-28), 자기 자신에게는 못 맡긴다', async () => {
    const worker = await newAgent('맡기려는 에이전트');
    const { run, member, site } = await jobOf(worker);
    const handed = await tool(run, 'delegate_task', { subtasks: [subtask(member, site)] });
    assert.equal(handed.ok, true, JSON.stringify(handed.body));
    const { run: again, site: other } = await jobOf(worker);
    const self = await tool(again, 'delegate_task', { subtasks: [subtask(worker, other)] });
    assert.equal(self.ok, false, JSON.stringify(self.body));
  });
});

describe('에이전트의 화면 읽기 browser_read (2026-11-24)', () => {
  /** 일반 일을 맡기고 빌려 그 작업 토큰을 받는다 */
  async function runTokenOf(agent: string): Promise<string> {
    const mark = randomUUID().slice(0, 8);
    ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId: agent,
        title: `청약 조사 ${mark}`,
        instruction: '오늘 청약 공고',
      }),
      201,
    );
    return String((await leased(mark)).run_token);
  }

  test('에이전트가 주소들을 맡기면 러너가 빈 창(blank)으로 읽고, 맡긴 에이전트만 결과를 받는다', async () => {
    const run = await runTokenOf(agentId);
    const urls = ['https://apply.example/notice?page=1', 'https://apply.example/notice?page=2'];
    const requestId = randomUUID();
    const asked = await tool(run, 'browser_read', { request_id: requestId, urls });
    assert.equal(asked.ok, true, JSON.stringify(asked.body));
    const items = asked.body.reads as Json[];
    assert.deepEqual(
      items.map((r) => [r.url, r.status]),
      urls.map((u) => [u, 'requested']),
    );
    assert.equal(items[0]?.text, undefined, '맡길 때는 id와 상태만');
    const again = await tool(run, 'browser_read', { request_id: requestId, urls });
    assert.deepEqual(
      (again.body.reads as Json[]).map((r) => r.id),
      items.map((r) => r.id),
      '같은 request_id는 한 번',
    );

    const pending = await tool(runner, 'browser_tab_pending');
    const mine = (pending.body.reads as Json[]).filter((r) => items.some((i) => i.id === r.id));
    assert.deepEqual(
      mine.map((r) => r.blank),
      [true, true],
      '에이전트의 읽기는 로그인 없는 빈 창으로',
    );
    const waiting = pending.body.waiting as Json;
    assert.deepEqual(
      Object.keys(waiting).sort(),
      ['clicks', 'logins', 'runs'],
      '러너가 다른 고리를 깨울지 알도록 꺼낼 일이 있는지도 싣는다 (2026-11-28)',
    );
    assert.ok(Object.values(waiting).every((v) => typeof v === 'boolean'));
    ok(await api.request('POST', `${BASE}/reads`, owner, { url: 'https://owner.example/' }));
    const ownerRead = ((await tool(runner, 'browser_tab_pending')).body.reads as Json[]).find(
      (r) => r.url === 'https://owner.example/',
    );
    assert.equal(ownerRead?.blank, false, '관리자의 읽기는 로그인된 프로필 그대로');

    const ids = items.map((r) => String(r.id));
    assert.equal(
      (await tool(runner, 'browser_tab_save', { id: ids[0], title: '공고', body: '1페이지 공고' }))
        .ok,
      true,
    );
    const half = await tool(run, 'browser_read_result', { ids, wait_seconds: 0 });
    assert.deepEqual(
      (half.body.reads as Json[]).map((r) => r.status),
      ['done', 'requested'],
    );
    assert.match(String(half.body.note), /다시 불러요/);
    await tool(runner, 'browser_tab_save', { id: ids[1], error: '주소를 열지 못했어요' });
    const done = await tool(run, 'browser_read_result', { ids, wait_seconds: 5 });
    const [first, second] = done.body.reads as Json[];
    assert.equal(first?.text, '1페이지 공고');
    assert.equal(first?.title, '공고');
    assert.equal(first?.truncated, false);
    assert.equal(second?.status, 'failed');
    assert.equal(second?.error, '주소를 열지 못했어요');

    // 다른 에이전트는 남의 읽기를 보지 못한다 (빈 목록)
    const stranger = await runTokenOf(await newAgent('다른 에이전트'));
    const peek = await tool(stranger, 'browser_read_result', { ids, wait_seconds: 0 });
    assert.deepEqual(peek.body.reads, []);
  });

  test('shot이면 러너가 남긴 화면 그림이 결과 답 뒤에 image로 붙는다 (글에는 싣지 않는다)', async () => {
    const run = await runTokenOf(agentId);
    const asked = await tool(run, 'browser_read', {
      request_id: randomUUID(),
      urls: ['https://bakery.example/', 'https://cafe.example/'],
      shot: true,
    });
    const ids = (asked.body.reads as Json[]).map((r) => String(r.id));
    const pending = ((await tool(runner, 'browser_tab_pending')).body.reads as Json[]).filter((r) =>
      ids.includes(String(r.id)),
    );
    assert.deepEqual(
      pending.map((r) => r.shot),
      [true, true],
    );
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]);
    const [first, second] = ids;
    assert.equal(
      (
        await tool(runner, 'browser_tab_save', {
          id: first,
          title: '빵',
          body: '빵집',
          shot: jpeg.toString('base64'),
        })
      ).ok,
      true,
    );
    const bad = await tool(runner, 'browser_tab_save', {
      id: second,
      title: '카페',
      body: '카페',
      shot: Buffer.from('그림 아님').toString('base64'),
    });
    assert.equal(bad.ok, false, '그림이 아니면 받지 않는다');
    assert.equal(
      (await tool(runner, 'browser_tab_save', { id: second, title: '카페', body: '카페' })).ok,
      true,
    );

    const res = await api.mcp(run, 'tools/call', {
      name: 'browser_read_result',
      arguments: { ids, wait_seconds: 0 },
    });
    const result = res.json().result as {
      content: { type: string; text?: string; data?: string; mimeType?: string }[];
      structuredContent: Json;
    };
    assert.deepEqual(
      (result.structuredContent.reads as Json[]).map((r) => r.shot),
      [true, false],
    );
    const images = result.content.filter((c) => c.type === 'image');
    assert.deepEqual(images, [
      { type: 'image', data: jpeg.toString('base64'), mimeType: 'image/jpeg' },
    ]);
    assert.doesNotMatch(String(result.content[0]?.text), /\/9j\//, '그림은 글(JSON)에 싣지 않는다');
    // 관리자 목록에는 그림을 싣지 않는다
    const listed = ok(await api.get(`${BASE}/reads`, owner)) as { reads: Json[] };
    assert.ok(listed.reads.every((r) => !('shot' in r)));
  });

  test('browser_read_keep (G2): 화면을 일의 작업에 "벤치마킹 · <제목>" 파일 결과물로 한 번 남기고, 작업 없는 일 · 남의 읽기는 거절', async () => {
    const room = ok(
      await api.request('POST', '/api/rooms', owner, {
        requestId: randomUUID(),
        kind: 'browser',
        name: `벤치마킹 ${randomUUID().slice(0, 6)}`,
      }),
      201,
    );
    const mark = randomUUID().slice(0, 8);
    const task = ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId,
        title: `벤치마킹 ${mark}`,
        instruction: '비슷한 서비스 첫 화면',
      }),
      201,
    );
    await api.service(Database).sql`
      UPDATE task.tasks SET payload = payload || jsonb_build_object('room_id', ${String(room.id)}::text)
      WHERE id = ${String(task.id)}`;
    const run = String((await leased(mark)).run_token);
    const asked = await tool(run, 'browser_read', {
      request_id: randomUUID(),
      urls: ['https://bench.example/', 'https://plain.example/'],
      shot: true,
    });
    const [withShot, noShot] = (asked.body.reads as Json[]).map((r) => String(r.id));
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    const notYet = await tool(run, 'browser_read_keep', { id: withShot, title: '벤치' });
    assert.equal(notYet.ok, false, '다 읽기 전에는 남기지 못한다');
    const saved = await tool(runner, 'browser_tab_save', {
      id: withShot,
      title: '벤치 서비스',
      body: '첫 화면',
      shot: png.toString('base64'),
    });
    assert.equal(saved.ok, true, JSON.stringify(saved.body));
    assert.equal(
      (await tool(runner, 'browser_tab_save', { id: noShot, title: '그림 없음', body: '글' })).ok,
      true,
    );
    const kept = await tool(run, 'browser_read_keep', {
      id: withShot,
      title: '벤치 / 첫 화면',
      note: '큰 머리글과 단추 하나',
    });
    assert.equal(kept.ok, true, JSON.stringify(kept.body));
    assert.equal(kept.body.room_id, room.id);
    const again = await tool(run, 'browser_read_keep', { id: withShot, title: '다른 이름' });
    assert.deepEqual(
      [again.body.item_id, again.body.version_id],
      [kept.body.item_id, kept.body.version_id],
      '같은 읽기는 한 번만 남는다',
    );
    const item = ok(await api.get(`/api/room-items/${String(kept.body.item_id)}`, owner));
    const json = JSON.stringify(item);
    assert.match(json, /벤치마킹 · 벤치 첫 화면/);
    assert.match(json, /image\/png/);
    assert.match(json, /출처: https:\/\/bench\.example\//);
    const file = await api.get(`/api/room-versions/${String(kept.body.version_id)}/file`, owner);
    assert.equal(file.status, 200);
    // 찾기 결과 카드의 그림 (2026-12-12): 관리자만, 그림이 없는 읽기는 404
    const shot = ok(await api.get(`/api/p/browser-tabs/reads/${withShot}/shot`, owner));
    assert.equal(shot.mime, 'image/png');
    assert.equal(shot.image, png.toString('base64'));
    assert.equal((await api.get(`/api/p/browser-tabs/reads/${noShot}/shot`, owner)).status, 404);
    assert.equal((await api.get(`/api/p/browser-tabs/reads/${withShot}/shot`)).status, 403);

    const none = await tool(run, 'browser_read_keep', { id: noShot, title: '없음' });
    assert.equal(none.ok, false);
    assert.match(JSON.stringify(none.body), /shot: true/);
    const plain = await runTokenOf(agentId);
    const mine = await tool(plain, 'browser_read', {
      request_id: randomUUID(),
      urls: ['https://noroom.example/'],
      shot: true,
    });
    const id = String((mine.body.reads as Json[])[0]?.id);
    const plainSaved = await tool(runner, 'browser_tab_save', {
      id,
      title: 't',
      body: 'b',
      shot: png.toString('base64'),
    });
    assert.equal(plainSaved.ok, true, JSON.stringify(plainSaved.body));
    const noRoom = await tool(plain, 'browser_read_keep', { id, title: '작업 없음' });
    assert.equal(noRoom.ok, false);
    assert.match(JSON.stringify(noRoom.body), /작업장의 작업이 없어요/);
    const other = await runTokenOf(await newAgent('다른 벤치마킹 에이전트'));
    const stranger = await tool(other, 'browser_read_keep', { id: withShot, title: '남의 것' });
    assert.equal(stranger.ok, false, '남의 읽기는 남기지 못한다');
    assert.match(JSON.stringify(stranger.body), /맡긴 읽기가 없어요/);
  });

  test('주소 모양 · 개수를 거르고, 기기 토큰은 부르지 못한다', async () => {
    const run = await runTokenOf(agentId);
    for (const urls of [[], ['ftp://files.example/a'], ['https://me:pw@site.example/']]) {
      const refused = await tool(run, 'browser_read', { request_id: randomUUID(), urls });
      assert.equal(refused.ok, false, JSON.stringify(urls));
    }
    const many = Array.from({ length: 11 }, (_, i) => `https://site.example/${i}`);
    assert.equal(
      (await tool(run, 'browser_read', { request_id: randomUUID(), urls: many })).ok,
      false,
    );
    assert.equal((await tool(run, 'browser_read_result', { ids: ['not-a-uuid'] })).ok, false);
    const device = await tool(runner, 'browser_read', {
      request_id: randomUUID(),
      urls: ['https://site.example/'],
    });
    assert.equal(device.ok, false, '러너 기기는 에이전트의 읽기를 맡기지 못한다');
  });
});

describe('같이 하기 (browser.site.help, 2026-11-30)', () => {
  const PAGE = 'https://blog.example/write';
  const needed = (token: string, taskId: string, more: Json = {}) =>
    tool(token, 'browser_help_needed', {
      task_id: taskId,
      page_url: PAGE,
      page_title: '글쓰기',
      image: JPEG,
      tab_id: 'tab-7',
      reason: '발행 버튼이 안 보여요',
      ask: '분류를 골라 주세요',
      ...more,
    });
  /** 러너가 같이 하기를 남기고 작업 토큰으로 결재를 올린다 */
  async function asked(site: Json): Promise<{ taskId: string; approval: Json; helpId: string }> {
    const { taskId, run } = await siteJob(site);
    const noted = await needed(runner, taskId);
    assert.equal(noted.ok, true, JSON.stringify(noted.body));
    assert.deepEqual(
      [noted.body.site_id, noted.body.site_version, noted.body.site_name],
      [site.id, site.version, SITE.name],
    );
    const raised = await tool(run, 'request_approval', {
      request_id: `browser-help:${noted.body.help_id}`,
      action: 'browser.site.help',
      target_kind: 'browser_site',
      target_id: site.id,
      target_version: site.version,
      note: '같이 하기: 발행 버튼이 안 보여요 · 물음: 분류를 골라 주세요',
    });
    assert.equal(raised.ok, true, JSON.stringify(raised.body));
    await drain();
    const approval = ok(await api.get(`/api/approvals/${raised.body.approval_id}`, owner));
    return { taskId, approval, helpId: String(noted.body.help_id) };
  }
  const helpRow = async (id: string) =>
    (
      await api.service(Database).sql`
      SELECT status, approval_id, tab_id, reason, ask FROM browser_tabs.helps WHERE id = ${id}`
    )[0];

  test('러너가 화면 · 까닭을 남기고 결재 → 대화 카드에 바로(카드에 싣지 않음), 30분 기한, 작업은 기다림', async () => {
    const site = await newSite();
    const { taskId, approval, helpId } = await asked(site);
    assert.equal(approval.status, 'pending');
    assert.equal((await taskOf(taskId)).status, 'waiting');
    const [row] = await api.service(Database).sql`
      SELECT chat_id, expires_at, created_at FROM task.approvals WHERE id = ${String(approval.id)}`;
    assert.equal(row?.chat_id, null, '사람이 바로 해야 하는 결재라 결과 카드에 싣지 않는다');
    const minutes = (row?.expires_at.getTime() - row?.created_at.getTime()) / 60_000;
    assert.ok(Math.abs(minutes - 30) < 1, `기한 30분: ${minutes}`);
    assert.deepEqual(
      { ...(await helpRow(helpId)) },
      {
        status: 'waiting',
        approval_id: null,
        tab_id: 'tab-7',
        reason: '발행 버튼이 안 보여요',
        ask: '분류를 골라 주세요',
      },
    );
    const { shots } = ok(await api.get(`${BASE}/shots?taskId=${taskId}`, owner)) as {
      shots: Json[];
    };
    assert.deepEqual(
      shots.map((s) => [s.kind, s.url]),
      [['help', PAGE]],
    );
  });

  test('이어서 하기(수정 요청): 관리자의 말과 함께 같은 작업이 다시 대기열로, 다음 실행은 그 탭(helped)에서', async () => {
    const site = await newSite();
    const { taskId, approval, helpId } = await asked(site);
    await decide(approval, 'revise', '분류는 일상으로 골랐어요');
    const task = await taskOf(taskId);
    assert.equal(task.status, 'queued');
    assert.equal((task.payload as Json).revisionNote, '분류는 일상으로 골랐어요');
    assert.equal((await helpRow(helpId))?.status, 'continued');
    await leased(String(task.title));
    const job = await tool(runner, 'browser_job', { task_id: taskId });
    assert.deepEqual(job.body.helped, {
      page_url: PAGE,
      tab_id: 'tab-7',
      reason: '발행 버튼이 안 보여요',
    });
    assert.equal((job.body.site as Json).id, site.id, '같은 사이트의 일로 이어진다');
  });

  test('내가 마칠게요(승인): 작업이 끝으로(완료) · 다시 와도 같다', async () => {
    const site = await newSite();
    const { taskId, approval, helpId } = await asked(site);
    await decide(approval, 'approve');
    assert.equal((await taskOf(taskId)).status, 'done');
    assert.deepEqual(
      [(await helpRow(helpId))?.status, (await helpRow(helpId))?.approval_id],
      ['finished', approval.id],
    );
    const again = await api.request('POST', `/api/approvals/${approval.id}/decide`, owner, {
      version: approval.version,
      decision: 'approve',
    });
    assert.equal(again.status, 409, '이미 정한 결재는 다시 정하지 못한다');
    await drain();
    assert.equal((await taskOf(taskId)).status, 'done');
  });

  test('30분 동안 답이 없으면 결재가 반려되고 작업은 실패(까닭과 함께), 같이 하기는 닫힌다', async () => {
    const site = await newSite();
    const { taskId, approval, helpId } = await asked(site);
    // 기한이 지나면 서버가 같은 결정(반려, HelpWait.LAPSED)을 한다 (기한 판단은 approval.test가 본다)
    await decide(approval, 'reject', '30분 동안 답이 없어 같이 하기를 멈췄어요');
    const lapsed = ok(await api.get(`/api/approvals/${approval.id}`, owner));
    assert.equal(lapsed.status, 'rejected');
    const task = await taskOf(taskId);
    assert.equal(task.status, 'failed');
    assert.match(String((task.result as Json).error), /30분 동안 답이 없어/);
    assert.equal((await helpRow(helpId))?.status, 'closed');
  });

  test('보는 사람별: 쥐지 않은 러너 · 까닭 없음은 받지 않고, 두 번째 같이 하기는 앞 줄을 닫는다', async () => {
    const site = await newSite();
    const { taskId } = await siteJob(site);
    const stranger = await needed(other, taskId);
    assert.equal(stranger.ok, false, '이 작업을 쥐지 않은 러너');
    const blank = await needed(runner, taskId, { reason: '' });
    assert.equal(blank.ok, false, '까닭은 꼭');
    const first = await needed(runner, taskId);
    const second = await needed(runner, taskId, { reason: '저장이 안 돼요', ask: undefined });
    assert.equal(second.ok, true, JSON.stringify(second.body));
    assert.equal((await helpRow(String(first.body.help_id)))?.status, 'closed');
    assert.equal((await helpRow(String(second.body.help_id)))?.ask, null);
  });
});

describe('이 화면에서 해 줘: 탭 → 사이트 (B3, 2026-12-05)', () => {
  const path = `${BASE}/screen/site`;
  const tab = 'B3TAB0000000000000000000000000001';

  test('방문자 · write 기기는 못 한다 (403)', async () => {
    for (const headers of [{}, writer]) {
      const res = await api.request(
        'POST',
        path,
        TestUser.visitor,
        { tab, url: 'https://x.example/' },
        headers,
      );
      assert.equal(res.status, 403, res.text);
    }
  });

  test('처음 보는 출처면 그 출처 하나로 사이트를 만들고, 다음부터는 같은 사이트', async () => {
    const url = 'https://b3-shop.example/cart?item=1';
    const first = ok(await api.request('POST', path, owner, { tab, url }));
    assert.equal(first.created, true);
    assert.equal(first.origin, 'https://b3-shop.example');
    assert.equal(first.name, 'b3-shop.example');
    const again = ok(
      await api.request('POST', path, owner, { tab, url: 'https://b3-shop.example/' }),
    );
    assert.equal(again.siteId, first.siteId);
    assert.equal(again.created, false);
    const sites = ok(await api.request('GET', `${BASE}/sites`, owner)).sites as Json[];
    const made = sites.find((s) => s.id === first.siteId);
    assert.deepEqual(made?.origins, ['https://b3-shop.example']);
  });

  test('와일드카드 출처의 사이트가 있으면 하위 도메인도 그 사이트', async () => {
    const wild = ok(
      await api.request('POST', `${BASE}/sites`, owner, {
        name: '와일드',
        startUrl: 'https://www.b3-wild.example/',
        origins: ['https://*.b3-wild.example'],
      }),
    );
    const found = ok(
      await api.request('POST', path, owner, { tab, url: 'https://app.b3-wild.example/x' }),
    );
    assert.equal(found.siteId, wild.id);
    assert.equal(found.created, false);
  });

  test('http(s)가 아닌 화면은 422, 맞지 않는 탭 id는 400', async () => {
    for (const url of ['about:blank', 'chrome://settings'])
      assert.equal((await api.request('POST', path, owner, { tab, url })).status, 422, url);
    const bad = { tab: '../x', url: 'https://b3-shop.example/' };
    assert.equal((await api.request('POST', path, owner, bad)).status, 400);
  });

  test('대화의 이 화면 참조: 대상 없이 맡긴 browse 일이 그 사이트 일이 되고, browser_job이 그 탭을 알린다', async () => {
    const url = 'https://b3-here.example/list?page=2';
    const screen = ok(await api.request('POST', path, owner, { tab, url }));
    const ref = { kind: 'screen', siteId: screen.siteId, tab, url };
    const mark = randomUUID().slice(0, 8);
    const two = await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: `두 화면 ${mark}`,
      refs: [ref, ref],
    });
    assert.equal(two.status, 422, two.text);
    const badTab = await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: `나쁜 탭 ${mark}`,
      refs: [{ ...ref, tab: '../x' }],
    });
    assert.equal(badTab.status, 400, badTab.text);
    // 가리키기 (U4b): 영역은 0~1 비율만, 넘치거나 비면 400
    for (const area of [
      { x: 0.5, y: 0.5, w: 0.6, h: 0.1 },
      { x: 0, y: 0, w: 0, h: 0.2 },
      { x: '0', y: 0, w: 0.2, h: 0.2 },
    ]) {
      const bad = await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: `나쁜 영역 ${mark}`,
        refs: [{ ...ref, area }],
      });
      assert.equal(bad.status, 400, bad.text);
    }
    ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: `이 화면에서 목록 정리 ${mark}`,
        refs: [{ ...ref, area: { x: 0.1, y: 0.25, w: 0.5, h: 0.12345 } }],
      }),
      201,
    );
    const turn = await leased(mark);
    const refs = ((turn.task as Json).payload as Json).refs as Json[];
    assert.deepEqual(refs[0]?.area, { x: 0.1, y: 0.25, w: 0.5, h: 0.123 });
    const member = await newAgent('이 화면 담당');
    const sub = randomUUID().slice(0, 8);
    const done = await tool(String(turn.run_token), 'delegate_task', {
      subtasks: [
        {
          request_id: randomUUID(),
          to_agent_id: member,
          kind: 'browse',
          title: `목록 정리 ${sub}`,
          instruction: '2쪽의 오래된 줄을 골라 주세요',
        },
      ],
    });
    assert.equal(done.ok, true, JSON.stringify(done.body));
    const job = await leased(sub);
    const target = job.target as Json;
    assert.deepEqual([target.kind, target.id], ['browser_site', screen.siteId]);
    const plan = await tool(runner, 'browser_job', { task_id: (job.task as Json).id });
    assert.equal(plan.ok, true, JSON.stringify(plan.body));
    assert.deepEqual(plan.body.here, { tab_id: tab, page_url: url });
  });
});
