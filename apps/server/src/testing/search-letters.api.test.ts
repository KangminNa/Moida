import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { Database, OutboxWorker } from '../modules/platform';
import { SearchLetterJob } from '../modules/search';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { SearchSite } from './search-site';

// 구독 메일 · 요청 글 (Moida 3 S5, docs/검색.md 13d · 13e). 보는 사람별:
//   방문자는 구독 · 요청 401, 가입한 사람은 자기 구독만, 콘솔(구독 메일 · 수집 · 칸)은 관리자만.
//   구독 수는 quota.subscriptions_max(기본 1): 넘으면 409 subscription_exists, replace로 바꾼다. 같은 검색은 409 already_subscribed.
//   요청 글: 카드가 모자란 질문 → 수집 일(search_collect, 작업 토큰은 수집 도구만) → finish_collect → 회차(찾지 못했어요)
//   → 자동 보내기가 꺼져 있으면 관리자가 보낸다 → 메일 한 통 · 원클릭 해지. 찾지 못한 요청은 횟수를 세지 않는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let worker: OutboxWorker;
let letters: SearchLetterJob;
let site: SearchSite;
let runner: string;
let reader: TestUser;
let other: TestUser;
const tag = `메일시험${randomUUID().slice(0, 6)}`;
const readerName = `letters${tag}`;
const savedWeb = process.env.MOIDA_WEB_URL;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as Json;
  return result.isError
    ? { ok: false, body: JSON.parse(result.content?.[0]?.text ?? '{}') as Json }
    : { ok: true, body: (result.structuredContent ?? {}) as Json };
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

async function quota(over: Json): Promise<void> {
  const now = ok(await api.get('/api/search/quota', owner));
  ok(
    await api.request('PUT', '/api/search/quota', owner, {
      freeTotal: now.freeTotal,
      weekly: now.weekly,
      spaceDaily: now.spaceDaily,
      lettersAuto: now.lettersAuto,
      subscriptionsMax: now.subscriptionsMax,
      collectsDaily: now.collectsDaily,
      requestsOpen: now.requestsOpen,
      ...over,
      version: now.version,
    }),
  );
}

/** 그 수집의 task를 러너가 빌린다 (작업 토큰) */
async function lease(collectId: string): Promise<string> {
  await drain();
  const rows = await db.sql<{ id: string }[]>`
    SELECT id FROM task.tasks WHERE request_id = ${`search-collect:${collectId}`}`;
  assert.equal(rows.length, 1, '수집마다 일 하나');
  for (let i = 0; i < 20; i++) {
    const { body } = await tool(runner, 'next_jobs', { tools: ['claude'], own_logins: ['claude'] });
    const job = (body.jobs as Json[]).find((j) => (j.task as Json).id === rows[0]?.id);
    if (job) return String(job.run_token);
  }
  throw new Error('수집 일을 빌리지 못했어요');
}

before(async () => {
  // 메일의 해지 링크는 웹 주소로 만든다 (없으면 422 mail_closed)
  process.env.MOIDA_WEB_URL = 'http://localhost:3999';
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  letters = api.service(SearchLetterJob);
  site = await SearchSite.open(api, owner);
  runner = String(
    ok(
      await api.request('POST', '/api/devices/runner', owner, {
        requestId: randomUUID(),
        name: 'search-letters-runner',
      }),
      201,
    ).token,
  );
  // 다른 시험이 남긴 일이 이 러너에게 먼저 가지 않게
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  await quota({
    freeTotal: 10,
    weekly: 3,
    lettersAuto: false,
    subscriptionsMax: 1,
    collectsDaily: 30,
    requestsOpen: 3,
  });
  reader = await site.reader(readerName);
  other = await site.reader(`other${tag}`);
});

after(async () => {
  await quota({ lettersAuto: false, subscriptionsMax: 1 });
  process.env.MOIDA_WEB_URL = savedWeb;
  await api.close();
});

describe('구독', () => {
  let first: Json = {};

  test('방문자는 401, 콘솔의 구독 메일 · 수집은 가입한 사람에게 닫혀 있다', async () => {
    assert.equal((await api.get('/api/subscriptions')).status, 401);
    const post = await api.request('POST', '/api/subscriptions', TestUser.visitor, {
      q: `${tag} 축제`,
      cadence: 'weekly',
      format: 'list',
    });
    assert.equal(post.status, 401, post.text);
    for (const path of ['/api/search/letters', '/api/search/collects', '/api/search/topics'])
      assert.ok([401, 403].includes((await api.get(path, reader)).status), path);
  });

  test('틀린 모양은 400 (한 번 구독은 요청 글의 길)', async () => {
    const res = await api.request('POST', '/api/subscriptions', reader, {
      q: `${tag} 축제`,
      cadence: 'once',
      format: 'list',
    });
    assert.equal(res.status, 400, res.text);
  });

  test('구독하기 → 내 구독, 같은 검색은 409 already_subscribed', async () => {
    first = ok(
      await api.request('POST', '/api/subscriptions', reader, {
        q: `${tag} 축제`,
        cadence: 'weekly',
        format: 'list',
      }),
      201,
    );
    assert.equal(first.status, 'active');
    const again = await api.request('POST', '/api/subscriptions', reader, {
      q: `${tag}   축제`,
      cadence: 'daily',
      format: 'calendar',
    });
    assert.equal(again.status, 409, again.text);
    assert.equal(again.json().reason, 'already_subscribed');
    const mine = ok(await api.get('/api/subscriptions', reader));
    assert.deepEqual(
      (mine.subscriptions as Json[]).map((s) => s.id),
      [first.id],
    );
    assert.equal(mine.limits.subscriptionsMax, 1);
    const theirs = ok(await api.get('/api/subscriptions', other));
    assert.equal((theirs.subscriptions as Json[]).length, 0, '남의 구독은 보이지 않는다');
  });

  test('한도(1개)가 차면 409 subscription_exists, replace로 바꾼다', async () => {
    const full = await api.request('POST', '/api/subscriptions', reader, {
      q: `${tag} 전시`,
      cadence: 'weekly',
      format: 'list',
    });
    assert.equal(full.status, 409, full.text);
    assert.equal(full.json().reason, 'subscription_exists');
    const theirs = await api.request('POST', '/api/subscriptions', other, {
      q: `${tag} 전시`,
      cadence: 'weekly',
      format: 'list',
      replace: first.id,
    });
    assert.equal(theirs.status, 403, '남의 구독은 바꾸지 못한다');
    const swapped = ok(
      await api.request('POST', '/api/subscriptions', reader, {
        q: `${tag} 전시`,
        cadence: 'weekly',
        format: 'list',
        replace: first.id,
      }),
      201,
    );
    const mine = ok(await api.get('/api/subscriptions', reader));
    const active = (mine.subscriptions as Json[]).filter((s) => s.status === 'active');
    assert.deepEqual(
      active.map((s) => s.id),
      [swapped.id],
    );
    first = swapped;
  });

  test('관리자가 한도를 2로 올리면 두 번째 구독을 받는다, 0이면 422 subscriptions_closed', async () => {
    await quota({ subscriptionsMax: 2 });
    ok(
      await api.request('POST', '/api/subscriptions', reader, {
        q: `${tag} 공연`,
        cadence: 'daily',
        format: 'calendar',
      }),
      201,
    );
    await quota({ subscriptionsMax: 0 });
    const closed = await api.request('POST', '/api/subscriptions', other, {
      q: `${tag} 공연`,
      cadence: 'daily',
      format: 'list',
    });
    assert.equal(closed.status, 422, closed.text);
    assert.equal(closed.json().reason, 'subscriptions_closed');
    await quota({ subscriptionsMax: 1 });
  });

  test('때 · 모양 바꾸기 (버전), 그만 받기는 204이고 남의 것은 못 한다', async () => {
    const changed = ok(
      await api.request('PATCH', `/api/subscriptions/${first.id}`, reader, {
        cadence: 'daily',
        format: 'calendar',
        version: first.version,
      }),
    );
    assert.equal(changed.cadence, 'daily');
    const stale = await api.request('PATCH', `/api/subscriptions/${first.id}`, reader, {
      cadence: 'weekly',
      format: 'list',
      version: first.version,
    });
    assert.equal(stale.status, 409, stale.text);
    assert.equal(
      (await api.request('DELETE', `/api/subscriptions/${first.id}`, other)).status,
      403,
    );
    assert.equal(
      (await api.request('DELETE', `/api/subscriptions/${first.id}`, reader)).status,
      204,
    );
    assert.equal(
      (await api.request('DELETE', `/api/subscriptions/${first.id}`, reader)).status,
      204,
    );
  });

  test('틀린 해지 링크는 404', async () => {
    const res = await api.get(
      `/api/subscriptions/unsubscribe?t=${randomUUID()}.xxxxxxxxxxxxxxxxxxxxxx`,
    );
    assert.equal(res.status, 404, res.text);
  });
});

describe('요청 글', () => {
  const q = `${tag}없는행사 알려줘`;
  let collectId = '';
  let subscriptionId = '';
  let issueId = '';

  test('방문자는 401, 가입한 사람의 요청은 수집을 열고 한 번 구독을 만든다', async () => {
    const visitor = await api.request('POST', '/api/search/requests', TestUser.visitor, {
      requestId: randomUUID(),
      q,
    });
    assert.equal(visitor.status, 401, visitor.text);
    const requestId = randomUUID();
    const made = ok(
      await api.request('POST', '/api/search/requests', reader, { requestId, q }),
      201,
    );
    collectId = String(made.collect.id);
    subscriptionId = String(made.subscriptionId);
    assert.equal(made.collect.status, 'collecting');
    const again = ok(
      await api.request('POST', '/api/search/requests', reader, { requestId, q }),
      201,
    );
    assert.equal(again.subscriptionId, subscriptionId, '같은 requestId는 한 번');
    const joined = ok(
      await api.request('POST', '/api/search/requests', other, { requestId: randomUUID(), q }),
      201,
    );
    assert.equal(joined.collect.id, collectId, '같은 질문의 도는 수집에 함께 탄다');
    const mine = ok(await api.get('/api/subscriptions', reader));
    assert.ok((mine.requests as Json[]).some((s) => s.id === subscriptionId));
    const listed = ok(await api.get('/api/search/collects', owner));
    assert.ok((listed.items as Json[]).some((c) => c.id === collectId));
  });

  test('수집 일의 작업 토큰: 수집 도구만 보고, 그 수집만 읽는다', async () => {
    const token = await lease(collectId);
    const listed = await api.mcp(token, 'tools/list');
    const names = ((listed.json().result as Json).tools as Json[]).map((t) => t.name);
    for (const name of ['search_collect_brief', 'save_card', 'finish_collect'])
      assert.ok(names.includes(name), name);
    for (const name of ['search_cards', 'save_article', 'search_population'])
      assert.ok(!names.includes(name), name);
    assert.equal(
      (await tool(token, 'search_collect_brief', { collect_id: randomUUID() })).ok,
      false,
    );
    const brief = await tool(token, 'search_collect_brief', { collect_id: collectId });
    assert.ok(brief.ok, JSON.stringify(brief.body));
    assert.equal(brief.body.q, q);
    const done = await tool(token, 'finish_collect', {
      collect_id: collectId,
      category: '행사',
      region: '',
      note: '공식 페이지에서 찾지 못했어요',
    });
    assert.ok(done.ok, JSON.stringify(done.body));
    const late = await tool(token, 'save_card', {
      request_id: randomUUID(),
      kind: 'event',
      category: '행사',
      title: `${tag} 늦은 카드`,
      line: '끝난 수집에는 넣지 못한다',
      url: 'https://example.org/late',
      source_name: '시험',
      collect_id: collectId,
    });
    assert.equal(late.ok, false, '끝난 수집에는 카드를 넣지 못한다');
  });

  test('수집 뒤 회차: 찾지 못했어요 한 통이 ready로, 관리자만 보낸다', async () => {
    await letters.run();
    const list = ok(await api.get('/api/search/letters?status=ready', owner));
    const issue = (list.items as Json[]).find((i) => i.q === q);
    assert.ok(issue, '요청 글의 회차');
    issueId = String(issue.id);
    assert.equal(issue.reason, 'not_found');
    assert.equal(issue.cadence, 'once');
    const detail = ok(await api.get(`/api/search/letters/${issueId}`, owner));
    assert.ok(String(detail.markdown).length > 0);
    assert.ok(
      [401, 403].includes(
        (await api.request('POST', `/api/search/letters/${issueId}/send`, reader)).status,
      ),
    );
    const sent = ok(await api.request('POST', `/api/search/letters/${issueId}/send`, owner));
    assert.equal(sent.status, 'sending');
    const twice = await api.request('POST', `/api/search/letters/${issueId}/send`, owner);
    assert.equal(twice.status, 422, twice.text);
    assert.equal(twice.json().reason, 'not_ready');
  });

  test('보내기: 요청한 두 사람에게 한 통씩, 한 번 구독은 끝나고 횟수는 세지 않는다', async () => {
    await letters.run();
    const box = site.mailbox.to(SearchSite.emailOf(readerName));
    const mail = box.find((m) => m.text.includes('해지: '));
    assert.ok(mail, '요청 글 메일');
    assert.equal(
      site.mailbox.to(SearchSite.emailOf(`other${tag}`)).filter((m) => m.text.includes('해지: '))
        .length,
      1,
    );
    const issue = ok(await api.get(`/api/search/letters/${issueId}`, owner));
    assert.equal(issue.status, 'sent');
    const mine = ok(await api.get('/api/subscriptions', reader));
    const done = (mine.requests as Json[]).find((s) => s.id === subscriptionId);
    assert.ok(!done || done.status === 'done');
    const uses =
      await db.sql`SELECT 1 FROM search.uses u JOIN account.members r ON r.id = u.reader_id
      WHERE r.email = ${SearchSite.emailOf(readerName)}`;
    assert.equal(uses.length, 0, '찾지 못한 요청은 세지 않는다');

    const t = new URL(String(/해지: (\S+)/.exec(mail.text)?.[1])).searchParams.get('t');
    assert.ok(t);
    const look = ok(await api.get(`/api/subscriptions/unsubscribe?t=${encodeURIComponent(t)}`));
    assert.equal(look.q, q);
    const post = await api.request(
      'POST',
      `/api/subscriptions/unsubscribe?t=${encodeURIComponent(t)}`,
      TestUser.visitor,
    );
    assert.equal(post.status, 204, post.text);
  });

  test('주제 칸: 관리자만 켜고 끈다', async () => {
    const topics = ok(await api.get('/api/search/topics', owner));
    const cell = (topics.items as Json[]).find((t) => t.category === '행사' && t.region === '');
    assert.ok(cell, 'finish_collect가 올린 후보 칸');
    assert.equal(cell.status, 'candidate');
    const body = { status: 'active', version: cell.version };
    assert.ok(
      [401, 403].includes(
        (await api.request('PATCH', `/api/search/topics/${cell.id}`, reader, body)).status,
      ),
    );
    const on = ok(await api.request('PATCH', `/api/search/topics/${cell.id}`, owner, body));
    assert.equal(on.status, 'active');
  });
});
