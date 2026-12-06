import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Database, OutboxWorker } from '../modules/platform';
import { ReviewJob } from '../modules/workshop';
import { ApiClient, type ApiResult, type TestUser } from './api-client';

// 검토 먼저 (docs/작업장.md 14.6, W3e-2): 관리자가 작업에 켜면 회원 · 에이전트의 새 버전마다 검토가 줄 서고,
// 2분 뒤 그 버전이 아직 마지막이면 검토자 에이전트의 일(room_review)이 열린다. 교정은 review_id를 붙인 제안 · 댓글,
// 끝은 room_review_done. 관리자 버전은 검토하지 않고, 하루 수를 넘으면 daily_limit, 더 새 버전이 있으면 newer,
// 30분 안에 판정이 없으면 failed. 진짜 AI 없이 작업 토큰으로 도구를 부른다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let runner: string;
let worker: OutboxWorker;
let job: ReviewJob;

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
async function tool(token: string, name: string, args: Json = {}): Promise<Json> {
  const answer = await call(token, name, args);
  assert.equal(answer.error, undefined, JSON.stringify(answer));
  return answer;
}

/** 검토 먼저를 켠 블로그 작업 */
async function room(daily = 20): Promise<Json> {
  const body = {
    requestId: randomUUID(),
    kind: 'design',
    name: `검토 ${randomUUID().slice(0, 6)}`,
  };
  const r = ok(await api.request('POST', '/api/rooms', owner, body), 201);
  ok(
    await api.request('PATCH', `/api/rooms/${r.id}`, owner, {
      version: r.version,
      reviewFirst: true,
      reviewDaily: daily,
    }),
  );
  return r;
}

/** 맞는 일이 나올 때까지 빌린다. 전체 시험에서는 앞 시험들의 일이 대기열에 남아 있어 비워 가며 찾는다 */
async function jobOf(match: (j: Json) => boolean): Promise<Json> {
  let empty = 0;
  for (let i = 0; i < 100 && empty < 3; i++) {
    const { jobs } = await tool(runner, 'next_jobs', { limit: 5 });
    const found = (jobs as Json[]).find(match);
    if (found) return found;
    if ((jobs as Json[]).length > 0) continue;
    empty += 1;
    await drain();
  }
  throw new Error('일을 빌리지 못했다');
}

/** 그 작업에 묶인 대화의 회차 일 (에이전트가 글을 쓰는 쪽) */
async function writer(roomId: string): Promise<Json> {
  const chat = ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '글 하나 써 줘',
      roomId,
    }),
    201,
  );
  return jobOf((j) => j.task.payload.chat?.chatId === chat.id);
}

/** 그 결과물의 i번째 버전(새 버전부터)의 검토 (없으면 null) */
async function reviewAt(itemId: string, i = 0): Promise<Json> {
  const item = ok(await api.get(`/api/room-items/${itemId}`, owner));
  return item.versions[i].review;
}

/** 모으는 2분이 지난 것처럼 당기고 마감 작업을 한 번 돌린다 */
async function tick(itemId: string, minutes = 3): Promise<void> {
  await drain();
  await db.sql`
    UPDATE workshop.reviews SET created_at = created_at - make_interval(mins => ${minutes})
    WHERE item_id = ${itemId} AND state = 'queued'`;
  await job.run();
  await drain();
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  // 검토자 에이전트가 이 일을 맡으니 멈추지 않는다 (pauseGateReviewer를 쓰지 않는다). 앞 파일이 멈췄으면 깨운다
  await db.sql`UPDATE task.agents SET status = 'active' WHERE preset = 'reviewer' AND deleted_at IS NULL`;
  worker = api.service(OutboxWorker);
  job = api.service(ReviewJob);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, {
    name: '검토 먼저',
    siteUrl: api.baseUrl,
    version,
  });
  runner = await api.connectDevice(owner, 'review-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'review-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
});
after(async () => {
  await api.close();
});
beforeEach(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
});

describe('검토 먼저 (W3e-2)', () => {
  test('에이전트의 새 글 → 검토자 에이전트의 일 → 교정(제안 · 댓글) → 판정이 버전에 붙는다', async () => {
    const r = await room();
    const detail = ok(await api.get(`/api/rooms/${r.id}`, owner));
    assert.deepEqual(detail.review, { on: true, daily: 20, today: 0 });

    const w = await writer(r.id);
    const { item } = await tool(w.run_token, 'room_put', { title: '첫 글', body: '# 안녕' });
    await drain();
    const queued = await reviewAt(item.id);
    assert.equal(queued.state, 'queued');

    // 2분이 지나기 전에는 그대로
    await job.run();
    assert.equal((await reviewAt(item.id)).state, 'queued');

    await tick(item.id);
    const opened = await reviewAt(item.id);
    assert.equal(opened.state, 'open');
    const review = await jobOf((j) => j.task.payload.reviewId === opened.id);
    assert.equal(review.task.kind, 'room_review');
    const [agent] = await db.sql<{ preset: string | null }[]>`
      SELECT a.preset FROM task.tasks t JOIN task.agents a ON a.id = t.agent_id
      WHERE t.id = ${review.task.id}`;
    assert.equal(agent?.preset, 'reviewer', '검토자 에이전트가 맡는다');
    assert.equal(ok(await api.get(`/api/rooms/${r.id}`, owner)).review.today, 1);

    // 교정 없이 고칠 것은 안 된다
    const empty = await call(review.run_token, 'room_review_done', {
      review_id: opened.id,
      verdict: 'fix',
      summary: '고칠 게 있어요',
    });
    assert.match(empty.error, /제안이나 댓글/);
    // 다른 결과물에 교정을 붙이지 못한다 · 새 글은 교정이 아니다
    const other = await tool(w.run_token, 'room_put', { title: '다른 글', body: 'x' });
    assert.match(
      (
        await call(review.run_token, 'room_put', {
          item_id: other.item.id,
          body: 'y',
          review_id: opened.id,
        })
      ).error,
      /검토하는 결과물/,
    );
    assert.match(
      (await call(review.run_token, 'room_put', { title: 't', body: 'y', review_id: opened.id }))
        .error,
      /item_id/,
    );

    const fixed = await tool(review.run_token, 'room_put', {
      item_id: item.id,
      body: '# 안녕하세요',
      note: '인사',
      review_id: opened.id,
    });
    assert.equal(fixed.suggestion.reviewId, opened.id);
    const note = await tool(review.run_token, 'room_comment', {
      body: '제목이 짧아요',
      item_version_id: item.versions[0].id,
      review_id: opened.id,
    });
    assert.equal(note.reviewId, opened.id);

    const done = await tool(review.run_token, 'room_review_done', {
      review_id: opened.id,
      verdict: 'fix',
      summary: '인사를 고쳤어요',
    });
    assert.equal(done.state, 'done');
    assert.equal(done.verdict, 'fix');
    const after = await reviewAt(item.id);
    assert.equal(after.verdict, 'fix');
    assert.equal(after.summary, '인사를 고쳤어요');

    // 끝난 검토: 다시 판정 · 교정은 409
    assert.match(
      (
        await call(review.run_token, 'room_review_done', {
          review_id: opened.id,
          verdict: 'pass',
          summary: 'x',
        })
      ).error,
      /끝난 검토/,
    );
    assert.match(
      (
        await call(review.run_token, 'room_comment', {
          body: '하나 더',
          review_id: opened.id,
        })
      ).error,
      /끝난 검토/,
    );
    // 그 검토의 토큰이 아니면 없는 검토
    assert.match(
      (await call(w.run_token, 'room_comment', { body: 'x', review_id: opened.id })).error,
      /없는 검토/,
    );
    assert.match(
      (
        await call(w.run_token, 'room_review_done', {
          review_id: opened.id,
          verdict: 'pass',
          summary: 'x',
        })
      ).error,
      /없는 검토|권한|scope/,
    );
  });

  test('관리자 버전은 검토하지 않고, 더 새 버전이 있으면 newer, 하루 수를 넘으면 daily_limit, 꺼지면 off', async () => {
    const r = await room(2);
    const w = await writer(r.id);
    const { item } = await tool(w.run_token, 'room_put', { title: '글', body: 'a' });
    await drain();
    // 관리자가 v2를 저장: v2는 검토 없음, v1의 검토는 마감에 newer
    const owned = ok(
      await api.request('POST', `/api/room-items/${item.id}/versions`, owner, {
        version: item.version,
        body: 'b',
      }),
      201,
    );
    assert.equal(owned.versions[0].n, 2);
    await tick(item.id);
    const v2 = await reviewAt(item.id, 0);
    const v1 = await reviewAt(item.id, 1);
    assert.equal(v2, null, '관리자 버전은 검토하지 않는다');
    assert.equal(v1.state, 'skipped');
    assert.equal(v1.skipReason, 'newer');

    // 하루 2개: 셋째 새 글은 daily_limit (newer로 건너뛴 것도 하루 수에 든다)
    const second = await tool(w.run_token, 'room_put', { title: '둘째', body: 'c' });
    const third = await tool(w.run_token, 'room_put', { title: '셋째', body: 'd' });
    await drain();
    // 두 버전의 이벤트는 어느 쪽이 먼저 처리될지 모른다: 하나는 줄 서고 하나는 daily_limit
    const pair: Json[] = [await reviewAt(second.item.id), await reviewAt(third.item.id)];
    assert.deepEqual(pair.map((v) => v.skipReason ?? v.state).sort(), ['daily_limit', 'queued']);
    const queuedItem = pair[0]?.state === 'queued' ? second.item : third.item;
    assert.equal(ok(await api.get(`/api/rooms/${r.id}`, owner)).review.today, 2);

    // 줄 선 뒤에 끄면 off
    const now = ok(await api.get(`/api/rooms/${r.id}`, owner)).room;
    ok(
      await api.request('PATCH', `/api/rooms/${r.id}`, owner, {
        version: now.version,
        reviewFirst: false,
      }),
    );
    await tick(queuedItem.id);
    const off = await reviewAt(queuedItem.id);
    assert.equal(off.skipReason, 'off');
  });

  test('30분 안에 판정이 없으면 failed, 꺼진 작업은 줄 서지 않는다', async () => {
    const r = await room();
    const w = await writer(r.id);
    const { item } = await tool(w.run_token, 'room_put', { title: '글', body: 'a' });
    await tick(item.id);
    const opened = await reviewAt(item.id);
    assert.equal(opened.state, 'open');
    await db.sql`
      UPDATE workshop.reviews SET opened_at = opened_at - interval '31 minutes' WHERE id = ${opened.id}`;
    await job.run();
    assert.equal((await reviewAt(item.id)).state, 'failed');

    const plain = ok(
      await api.request('POST', '/api/rooms', owner, {
        requestId: randomUUID(),
        kind: 'design',
        name: '끈 작업',
      }),
      201,
    );
    const w2 = await writer(plain.id);
    const made = await tool(w2.run_token, 'room_put', { title: '글', body: 'a' });
    await drain();
    assert.equal(await reviewAt(made.item.id), null);
  });

  test('설정은 관리자만, 하루 수는 1~100', async () => {
    const r = await room();
    const now = ok(await api.get(`/api/rooms/${r.id}`, owner)).room;
    assert.equal(
      (
        await api.request('PATCH', `/api/rooms/${r.id}`, owner, {
          version: now.version,
          reviewDaily: 0,
        })
      ).status,
      400,
    );
    const visitor = await api.request('PATCH', `/api/rooms/${r.id}`, undefined, {
      version: now.version,
      reviewFirst: false,
    });
    assert.ok([401, 403].includes(visitor.status), visitor.text);
    assert.equal(ok(await api.get(`/api/rooms/${r.id}`, owner)).review.on, true);
  });
});
