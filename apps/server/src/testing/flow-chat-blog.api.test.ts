import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { Database, OutboxWorker } from '../modules/platform';
import { ApiClient, type ApiResult, TestUser } from './api-client';

// 흐름 하나 (Moida 2 S6, 흐름 단위 시험): 대화 → Moda가 글쓰기 에이전트에게 맡김 → 블로그 앱 표에 임시 줄(app_row_save)
// → Moda가 회차를 끝냄 → 서버가 그 줄의 공개 승인을 올림 → 검토 루프(검토 점수 → Moda 판단) → 결과 카드 → 관리자 승인
// → 줄이 공개되어 방문자의 RSS(feed)에 보인다. task · community · blog가 이벤트와 Lookups로만 이어지는 길을 처음부터 끝까지 본다.
// AI는 띄우지 않는다: 러너 대신 시험이 일을 빌리고 끝낸다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let worker: OutboxWorker;
let runner: string;
let blogId: string;
const mark = randomUUID().slice(0, 8);

const PASS = JSON.stringify({
  verdict: 'pass',
  summary: '조건을 채움',
  checklist: [{ item: '카페 글', score: 5, ok: true, note: '줄을 읽음' }],
  fixes: [],
});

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
  const result = res.json().result as { isError?: boolean; structuredContent?: Json };
  assert.ok(!result.isError, `${name}: ${res.text}`);
  return result.structuredContent ?? {};
}

/** 고른 일 하나를 빌린다 (다른 일은 돌려준다) */
async function take(pick: (j: Json) => boolean, what: string): Promise<Json> {
  for (let i = 0; i < 20; i++) {
    const { jobs } = (await call(runner, 'next_jobs', { limit: 10 })) as { jobs: Json[] };
    const found = jobs.find(pick);
    for (const j of jobs)
      if (j !== found)
        await call(runner, 'release_job', { task_id: j.task.id, reason: '시험: 다른 일' });
    if (found) return found;
    if (jobs.length === 0) break;
  }
  throw new Error(`${what}이(가) 빌려지지 않았다`);
}

async function finish(job: Json, text: string): Promise<void> {
  await call(runner, 'submit_result', {
    task_id: job.task.id,
    request_id: randomUUID(),
    status: 'done',
    result: { text },
  });
  await drain();
}

const chatOf = (chatId: string, stage?: 'review' | 'accept') => (j: Json) => {
  const chat = j.task.payload?.chat as Json | undefined;
  if (chat?.chatId !== chatId) return false;
  if (stage === 'accept') return chat.accept === true;
  if (stage === 'review') return chat.review === true && chat.accept !== true;
  return chat.review !== true;
};

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '흐름', siteUrl: api.baseUrl, version });
  runner = await api.connectDevice(owner, `flow-runner-${mark}`);
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === `flow-runner-${mark}`) as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  blogId = await api.blogApp(owner);
  // 앞 시험 파일이 남긴 일과 섞이지 않게 열린 일을 닫고, 검토 에이전트를 켠다 (대표의 검토자 짝은 뗀다)
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  await db.sql`UPDATE task.agents SET status = 'active' WHERE preset IN ('reviewer', 'writer')`;
});

after(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  await api.close();
});

describe('흐름: 대화 → 맡김 → 앱 표의 임시 줄 → 검토 루프 → 결과 카드 → 승인 → 공개', () => {
  test('관리자가 카드에서 승인해야 글이 공개되고, 그 전에는 방문자에게 보이지 않는다', async () => {
    const title = `성수 카페 세 곳 ${mark}`;
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '블로그에 성수 카페 글 하나 써서 올려 줘',
        deliver: 'blog',
      }),
      201,
    );
    const lead = ok(await api.get('/api/agents/lead', owner)).lead as Json;
    ok(
      await api.request('PATCH', `/api/agents/${lead.id}`, owner, {
        reviewerId: null,
        version: lead.version,
      }),
    );

    // 1. Moda가 글쓰기 에이전트에게 맡긴다 (역할로)
    const turn = await take(chatOf(chat.id), '회차');
    const delegated = await call(String(turn.run_token), 'delegate_task', {
      subtasks: [
        {
          request_id: randomUUID(),
          role: 'writer',
          kind: 'draft_post',
          title: '카페 글',
          instruction: `블로그 앱(${blogId})의 posts에 성수 카페 글을 임시로`,
        },
      ],
    });
    const subtaskId = String((delegated.subtasks as Json[])[0]?.task_id);
    await drain();

    // 2. 글쓰기 에이전트가 블로그 앱의 글 표에 임시 줄을 쓴다 (승인 없이, 공개는 아님)
    const write = await take((j) => j.task.id === subtaskId, '글쓰기 일');
    const [writer] = await db.sql`SELECT preset FROM task.agents WHERE id = ${write.agent.id}`;
    assert.equal(writer?.preset, 'writer');
    const saved = await call(String(write.run_token), 'app_row_save', {
      request_id: randomUUID(),
      app_id: blogId,
      table: 'posts',
      values: { title, summary: '세 곳을 걸어서 돌았다', body: '## 첫 곳\n\n조용하다' },
    });
    assert.deepEqual([saved.status, saved.created], ['draft', true]);
    await finish(write, `글을 임시로 남겼어요. row_id ${saved.row_id}`);
    const feed = async () =>
      (ok(await api.get(`/api/community/feed/${blogId}`)).items as Json[]).map((i) => i.title);
    assert.ok(!(await feed()).includes(title), '임시 줄은 방문자에게 없다');

    // 3. Moda가 회차를 끝내면 서버가 그 줄의 공개 승인을 올리고 검토 루프가 돈다
    await finish(await take(chatOf(chat.id), '깬 회차'), '글쓰기 에이전트가 카페 글을 남겼어요');
    assert.equal(
      ok(await api.get(`/api/chats/${chat.id}`, owner)).card,
      null,
      '검토 전에는 카드 없음',
    );
    const review = await take(chatOf(chat.id, 'review'), '검토');
    assert.ok(String(review.instruction).includes(String(saved.row_id)), '검토는 그 줄을 본다');
    await finish(review, PASS);
    await finish(await take(chatOf(chat.id, 'accept'), 'Moda 판단'), PASS);

    // 4. 결과 카드: 그 줄의 공개 승인 하나, 검토 루프 통과
    const card = ok(await api.get(`/api/chats/${chat.id}`, owner)).card as Json;
    assert.ok(card, '결과 카드');
    assert.equal(card.gate.passed, true);
    const items = card.items as Json[];
    assert.deepEqual(
      items.map((i) => [i.action, i.targetId]),
      [['app.row.publish', saved.row_id]],
    );
    assert.ok(!(await feed()).includes(title), '승인 전에는 공개되지 않는다');
    assert.equal(
      (
        await api.request('POST', `/api/approvals/${card.id}/decide`, TestUser.visitor, {
          version: card.version,
          decision: 'approve',
          picked: [items[0]?.id],
        })
      ).status,
      403,
    );

    // 5. 관리자가 고른 것을 승인하면 줄이 공개되어 RSS에 보인다
    ok(
      await api.request('POST', `/api/approvals/${card.id}/decide`, owner, {
        version: card.version,
        decision: 'approve',
        picked: [items[0]?.id],
      }),
    );
    await drain();
    assert.ok((await feed()).includes(title), '승인 뒤 공개');
    const row = ok(await api.get(`/api/community/admin/rows/${saved.row_id}`, owner));
    assert.equal(row.row.status, 'published');
  });
});
