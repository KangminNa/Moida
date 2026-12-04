import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { Database, OutboxWorker } from '../modules/platform';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { SearchSite } from './search-site';

// 검색 글 (Moida 3 S3, docs/검색.md 13b): 가입한 사람의 검색 → 모집단에 글이 없으면 글 일(writing) → task search_write가
// Moda 에이전트에게 (API 키로 로그인한 엔진에서만) → 작업 토큰은 search_population · save_article만 보고 그 글 일만 읽는다
// → 서버 검사(모집단 밖 · 길이 · 옮겨 적기) → 글 저장 · 횟수 차감. 같은 모집단은 다시 쓰지 않고(ready),
// 같은 사람 · 같은 질문 · 같은 주는 한 번만 센다. 카드가 없으면 쓰지 않고 세지 않는다. 다 쓰면 429 quota_exceeded

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let worker: OutboxWorker;
let site: SearchSite;
let runner: string;
let reader: TestUser;
const tag = `글시험${randomUUID().slice(0, 6)}`;
const question = `${tag} 축제 알려줘`;
const cardIds: string[] = [];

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

const search = (q: string, as: TestUser = reader) =>
  api.get(`/api/search?q=${encodeURIComponent(q)}`, as);

/** 글 일의 task id (요청 id search-write:<글 일>) */
async function taskOf(writeId: string): Promise<string> {
  const rows = await db.sql<{ id: string }[]>`
    SELECT id FROM task.tasks WHERE request_id = ${`search-write:${writeId}`}`;
  assert.equal(rows.length, 1);
  return String(rows[0]?.id);
}

/** 그 글 일의 task를 러너가 빌린다 (작업 토큰) */
async function lease(writeId: string): Promise<{ token: string; job: Json }> {
  await drain();
  const taskId = await taskOf(writeId);
  for (let i = 0; i < 20; i++) {
    const { body } = await tool(runner, 'next_jobs', { tools: ['claude'] });
    const job = (body.jobs as Json[]).find((j) => (j.task as Json).id === taskId);
    if (job) return { token: String(job.run_token), job };
  }
  throw new Error('글 일을 빌리지 못했어요');
}

function body(items: Json[], over: Json = {}): Json {
  return {
    request_id: randomUUID(),
    title: `${tag} 이번 주 축제`,
    lead: '이번 주에 열리는 축제를 골랐어요.',
    glance: ['가까운 곳 둘'],
    items,
    related: [],
    brief: [],
    ...over,
  };
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  site = await SearchSite.open(api, owner);
  runner = String(
    ok(
      await api.request('POST', '/api/devices/runner', owner, {
        requestId: randomUUID(),
        name: 'search-write-runner',
      }),
      201,
    ).token,
  );
  ok(
    await api.request('PUT', '/api/ai/claude/key', owner, {
      token: `sk-ant-api03-${randomUUID().replaceAll('-', '')}`,
    }),
  );
  // 다른 시험이 남긴 일이 이 러너에게 먼저 가지 않게
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  const seen = ok(await api.get('/api/search/quota', owner)).version;
  ok(
    await api.request('PUT', '/api/search/quota', owner, {
      freeTotal: 2,
      weekly: 0,
      spaceDaily: 100,
      version: seen,
    }),
  );
  for (const name of ['한강 축제', '불꽃 축제']) {
    const made = ok(
      await api.request('POST', '/api/cards', owner, {
        requestId: randomUUID(),
        kind: 'event',
        category: '축제',
        title: `${tag} ${name}`,
        line: `${name}은 저녁에 열리고 강가에서 가까워요`,
        url: `https://example.org/${encodeURIComponent(name)}`,
        sourceName: '시험',
      }),
      201,
    );
    cardIds.push(String(made.card.id));
  }
  reader = await site.reader(`article${tag}`);
});

after(async () => {
  const seen = (await api.get('/api/search/quota', owner)).json().version;
  await api.request('PUT', '/api/search/quota', owner, {
    freeTotal: 10,
    weekly: 3,
    spaceDaily: 100,
    version: seen,
  });
  await api.close();
});

describe('검색 글', () => {
  let writeId = '';
  let articleId = '';

  test('방문자의 검색은 401: 검색은 가입한 사람만', async () => {
    const res = await search(question, TestUser.visitor);
    assert.equal(res.status, 401, res.text);
    assert.equal(res.json().reason, 'login_required');
  });

  test('글이 없는 모집단: 글 일을 열고 Moda 에이전트의 search_write를 요청한다 (아직 세지 않는다)', async () => {
    const found = ok(await search(question));
    assert.equal(found.article.status, 'writing');
    writeId = String(found.article.writeId);
    assert.equal(found.quota.freeLeft, 1, '쓰는 중인 글은 무료 몫을 잡아 둔다');
    await drain();
    const tasks = await db.sql<Json[]>`
      SELECT t.kind, a.lead FROM task.tasks t JOIN task.agents a ON a.id = t.agent_id
      WHERE t.request_id = ${`search-write:${writeId}`}`;
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0]?.kind, 'search_write');
    assert.equal(tasks[0]?.lead, true, '맡는 쪽은 대표');
    const again = ok(await search(question));
    assert.equal(again.article.status, 'writing');
    assert.equal(again.article.writeId, writeId, '같은 모집단에 도는 글 일은 하나');
  });

  test('구독 로그인으로만 일을 받는 러너는 빌리지 못한다 (API 키 엔진에서만)', async () => {
    const taskId = await taskOf(writeId);
    const { body } = await tool(runner, 'next_jobs', { tools: ['claude'], own_logins: ['claude'] });
    const job = (body.jobs as Json[]).find((j) => (j.task as Json).id === taskId);
    assert.equal(job, undefined);
  });

  test('작업 토큰: 두 도구만 보고, 그 글 일만 읽는다', async () => {
    const { token, job } = await lease(writeId);
    assert.equal((job.agent as Json).lead, false, '도구를 좁힌 일에는 lead 단락을 싣지 않는다');
    const listed = await api.mcp(token, 'tools/list');
    const names = ((listed.json().result as Json).tools as Json[]).map((t) => t.name).sort();
    assert.deepEqual(names, ['save_article', 'search_population']);
    assert.equal((await tool(token, 'search_cards', { q: tag })).ok, false);
    const other = await tool(token, 'search_population', { write_id: randomUUID() });
    assert.equal(other.ok, false, '다른 글 일은 읽지 못한다');
    const pop = await tool(token, 'search_population', { write_id: writeId });
    assert.ok(pop.ok, JSON.stringify(pop.body));
    assert.equal(pop.body.mode, 'new');
    const ids = (pop.body.cards as Json[]).map((c) => c.id);
    for (const id of cardIds) assert.ok(ids.includes(id));
    const first = (pop.body.cards as Json[])[0] ?? {};
    assert.ok(!('url' in first), '주소는 싣지 않는다');

    const outside = await tool(token, 'save_article', {
      write_id: writeId,
      ...body([{ card_id: randomUUID(), title: '없는 카드', lines: ['지어낸 줄'] }]),
    });
    assert.equal(outside.ok, false, '모집단 밖 카드는 거절');
    const w1 = ok(await api.get(`/api/search/writes/${writeId}`, reader));
    assert.equal(w1.status, 'writing');
    assert.equal(w1.tries, 1);

    const saved = await tool(token, 'save_article', {
      write_id: writeId,
      ...body(
        cardIds.map((id, i) => ({
          card_id: id,
          title: `항목 ${i + 1}`,
          lines: ['저녁에 가기 좋아요'],
        })),
      ),
    });
    assert.ok(saved.ok, JSON.stringify(saved.body));
    assert.equal(saved.body.status, 'saved');
    articleId = String(saved.body.article_id);
    const w2 = ok(await api.get(`/api/search/writes/${writeId}`, reader));
    assert.equal(w2.status, 'done');
    assert.equal(w2.articleId, articleId);
  });

  test('같은 모집단은 저장된 글 (ready), 같은 주의 같은 질문은 한 번만 센다', async () => {
    const found = ok(await search(question));
    assert.equal(found.article.status, 'ready');
    assert.equal(found.article.article.id, articleId);
    assert.equal(found.quota.freeLeft, 1);
    const again = ok(await search(question));
    assert.equal(again.quota.freeLeft, 1, '두 번째는 세지 않는다');
    const uses = await db.sql`SELECT 1 FROM search.uses WHERE article_id = ${articleId}`;
    assert.equal(uses.length, 1);
  });

  test('글 읽기: 가입한 사람 · 관리자만, 출처는 카드에서', async () => {
    assert.equal((await api.get(`/api/articles/${articleId}`)).status, 401);
    const read = ok(await api.get(`/api/articles/${articleId}`, reader));
    assert.equal(read.body.items.length, cardIds.length);
    assert.ok((read.sources as Json[]).every((s) => s.url.startsWith('https://example.org/')));
    const list = ok(await api.get('/api/articles', reader));
    assert.ok((list.items as Json[]).some((a) => a.id === articleId));
    const writes = ok(await api.get('/api/search/writes', owner));
    assert.ok((writes.items as Json[]).some((w) => w.id === writeId));
    assert.ok([401, 403].includes((await api.get('/api/search/writes', reader)).status));
  });

  test('카드가 없는 검색은 글 없이 none(empty), 세지 않는다', async () => {
    const empty = ok(await search(`${tag}없는말 ${randomUUID().slice(0, 4)}`));
    assert.equal(empty.article.status, 'none');
    assert.equal(empty.article.reason, 'empty');
    assert.equal(empty.quota.freeLeft, 1);
  });

  test('남은 횟수를 다 쓰면 429 quota_exceeded', async () => {
    const second = ok(await search(`${tag} 불꽃`));
    assert.equal(second.article.status, 'writing');
    assert.equal(second.quota.freeLeft, 0);
    const third = await search(`${tag} 한강`);
    assert.equal(third.status, 429, third.text);
    assert.equal(third.json().reason, 'quota_exceeded');
  });

  test('관리자의 검색은 횟수 없이 (시험)', async () => {
    const found = ok(await search(question, owner));
    assert.equal(found.quota, null);
  });
});
