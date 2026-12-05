import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { Database, OutboxWorker } from '../../platform';

// 템플릿 (docs/작업장.md 15.1, W4a): 관리자가 글 · 카드뉴스 · 화면 템플릿을 버전으로 쌓고 작업에 세 개까지 고른다.
// 고른 템플릿은 일의 room.templates로 가고, 글의 새 판은 서버가 규칙으로 검사해 판 옆에 남긴다 (막지 않는다).
// 작업을 보관하면 회고 에이전트의 일(room_retro)이 열리고, 회고는 template_propose로 제안만 낸다 (관리자가 받으면 새 버전).
// 진짜 AI 없이 작업 토큰으로 도구를 부른다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let runner: string;
let worker: OutboxWorker;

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

async function room(): Promise<Json> {
  const body = { requestId: randomUUID(), kind: 'blog', name: `틀 ${randomUUID().slice(0, 6)}` };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}

async function template(body: Json): Promise<Json> {
  return ok(
    await api.request('POST', '/api/templates', owner, { requestId: randomUUID(), ...body }),
    201,
  );
}

/** 그 작업에 묶인 대화의 회차 일 */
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

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '템플릿', siteUrl: api.baseUrl, version });
  runner = await api.connectDevice(owner, 'template-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'template-runner') as Json;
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

describe('템플릿 (W4a)', () => {
  test('관리자만 · 종류마다 칸 · 규칙 모양 · 낡은 버전은 409', async () => {
    assert.equal((await api.get('/api/templates')).status, 403);
    const post = await template({
      kind: 'post',
      name: '뉴스레터',
      guide: '짧게 씁니다',
      rules: { banned: ['혁신', '혁신'], maxChars: 2000 },
    });
    assert.equal(post.lastN, 1);
    assert.deepEqual(post.latest.rules, { banned: ['혁신'], maxChars: 2000 });
    assert.equal(post.versions.length, 1);

    const bad = async (body: Json, code: RegExp, status = 422) =>
      assert.match(
        (await api.request('POST', '/api/templates', owner, { requestId: randomUUID(), ...body }))
          .text,
        code,
        String(status),
      );
    await bad({ kind: 'post', name: 'x', rules: { tone: 'soft' } }, /rules_unknown/);
    await bad({ kind: 'post', name: 'x', rules: { headingMax: 9 } }, /rules_range/);
    await bad({ kind: 'post', name: 'x', html: '<p/>' }, /template_shape/);
    await bad(
      { kind: 'card', name: 'x', html: '<div>no</div>', width: 1080, height: 1350 },
      /template_slots/,
    );
    await bad({ kind: 'screen', name: 'x', html: '<p/>' }, /template_shape/);
    await bad({ kind: 'video', name: 'x' }, /template_kind/);
    const card = await template({
      kind: 'card',
      name: '봄 카드',
      html: '<h1 data-slot="title"></h1>',
      css: ':root{--c:#111}',
      width: 1080,
      height: 1350,
    });
    assert.equal(card.latest.width, 1080);

    const stale = await api.request('POST', `/api/templates/${post.id}/versions`, owner, {
      baseN: 0,
      guide: 'x',
    });
    assert.equal(stale.status, 409);
    assert.match(stale.text, /template_moved/);
    const v2 = ok(
      await api.request('POST', `/api/templates/${post.id}/versions`, owner, {
        baseN: 1,
        guide: '짧게, 한 문단 세 줄',
        rules: { minChars: 10 },
        note: '길이',
      }),
    );
    assert.equal(v2.lastN, 2);
    assert.deepEqual(
      v2.versions.map((v: Json) => v.n),
      [2, 1],
    );
    const list = ok(await api.get('/api/templates', owner));
    assert.ok(list.templates.some((t: Json) => t.id === post.id && t.latest.n === 2));
  });

  test('작업에 고르기 → 일의 room.templates · room_template · 글 판의 검사 · 보관하면 회고 → 제안 → 받기', async () => {
    const post = await template({
      kind: 'post',
      name: `글 ${randomUUID().slice(0, 4)}`,
      guide: '결론부터',
      rules: { banned: ['혁신'], minChars: 20 },
    });
    const archived = await template({ kind: 'post', name: '보관할 것' });
    ok(
      await api.request('POST', `/api/templates/${archived.id}/archive`, owner, {
        version: archived.version,
        archived: true,
      }),
    );
    const r = await room();
    const four = await api.request('PUT', `/api/rooms/${r.id}/templates`, owner, {
      templateIds: [randomUUID(), randomUUID(), randomUUID(), randomUUID()],
    });
    assert.equal(four.status, 400);
    const gone = await api.request('PUT', `/api/rooms/${r.id}/templates`, owner, {
      templateIds: [archived.id],
    });
    assert.match(gone.text, /template_archived/);
    const picked = ok(
      await api.request('PUT', `/api/rooms/${r.id}/templates`, owner, { templateIds: [post.id] }),
    );
    assert.deepEqual(
      picked.templates.map((t: Json) => t.id),
      [post.id],
    );

    const w = await writer(r.id);
    assert.deepEqual(
      w.room.templates.map((t: Json) => [t.id, t.kind, t.n, t.guide]),
      [[post.id, 'post', 1, '결론부터']],
    );
    assert.equal(w.room.templates[0].html, undefined, '지시문에는 html이 없다');
    const read = await tool(w.run_token, 'room_template', { template_id: post.id });
    assert.equal(read.n, 1);
    assert.match(
      (await call(w.run_token, 'room_template', { template_id: archived.id })).error,
      /고른 템플릿이 아니에요/,
    );

    const { item } = await tool(w.run_token, 'room_put', { title: '첫 글', body: '혁신 짧음' });
    await drain();
    await drain();
    const detail = ok(await api.get(`/api/room-items/${item.id}`, owner));
    const [check] = detail.versions[0].checks;
    assert.equal(check.n, 1);
    assert.deepEqual(check.issues.map((i: Json) => i.code).sort(), ['banned', 'too_short']);

    // 보관하면 회고 에이전트의 일이 한 번 열린다.
    // 앞 시험 파일들이 대표 말고 모든 에이전트를 멈춰 두고 끝나므로 회고 에이전트를 켠다 (lesson 시험과 같음)
    await db.sql`UPDATE task.agents SET status = 'active' WHERE preset = 'retro' AND deleted_at IS NULL`;
    const fresh = ok(await api.get(`/api/rooms/${r.id}`, owner));
    ok(
      await api.request('PATCH', `/api/rooms/${r.id}`, owner, {
        version: fresh.room.version,
        archived: true,
      }),
    );
    const retro = await jobOf((j) => j.task.kind === 'room_retro' && j.room?.id === r.id);
    const [agent] = await db.sql<{ preset: string | null }[]>`
      SELECT a.preset FROM task.tasks t JOIN task.agents a ON a.id = t.agent_id
      WHERE t.id = ${retro.task.id}`;
    assert.equal(agent?.preset, 'retro');
    assert.equal(retro.room.templates.length, 1);

    const proposal = await tool(retro.run_token, 'template_propose', {
      request_id: 'p1',
      template_id: post.id,
      base_n: 1,
      guide: '결론부터, 혁신이라는 말은 쓰지 않습니다',
      rules: { banned: ['혁신'], minChars: 10 },
      reason: '댓글에서 같은 지적이 두 번',
    });
    assert.equal(proposal.state, 'pending');
    assert.deepEqual(
      await tool(retro.run_token, 'template_propose', {
        request_id: 'p1',
        template_id: post.id,
        base_n: 1,
        reason: '다시',
      }),
      proposal,
      '같은 request_id는 처음 결과',
    );
    assert.match(
      (
        await call(retro.run_token, 'template_propose', {
          request_id: 'p2',
          template_id: post.id,
          base_n: 1,
          reason: '또',
        })
      ).error,
      /이미 제안/,
    );
    // 회고는 템플릿을 고치지 못한다: 쓰는 도구가 아니다
    assert.ok((await call(retro.run_token, 'room_put', { title: 'x', body: 'y' })).error);

    const one = ok(await api.get(`/api/templates/${post.id}`, owner));
    const p = one.proposals[0];
    assert.equal(p.state, 'pending');
    assert.equal(one.pendingProposals, 1);
    const accepted = ok(
      await api.request('POST', `/api/template-proposals/${p.id}/accept`, owner, {
        version: p.version,
      }),
    );
    assert.equal(accepted.lastN, 2);
    assert.equal(accepted.latest.byKind, 'agent');
    assert.equal(accepted.latest.proposalId, p.id);
    assert.equal(accepted.proposals[0].state, 'accepted');
    const twice = await api.request('POST', `/api/template-proposals/${p.id}/reject`, owner, {
      version: accepted.proposals[0].version,
    });
    assert.equal(twice.status, 409);

    // 되돌렸다 다시 보관해도 회고는 한 번
    const again = ok(await api.get(`/api/rooms/${r.id}`, owner));
    const back = ok(
      await api.request('PATCH', `/api/rooms/${r.id}`, owner, {
        version: again.room.version,
        archived: false,
      }),
    );
    ok(
      await api.request('PATCH', `/api/rooms/${r.id}`, owner, {
        version: back.version,
        archived: true,
      }),
    );
    await drain();
    const [row] = await db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM task.tasks WHERE kind = 'room_retro' AND payload->>'room_id' = ${r.id}`;
    assert.equal(row?.n, 1);
  });

  test('제안 뒤 템플릿이 바뀌면 받기는 409 template_moved', async () => {
    const post = await template({ kind: 'post', name: `옮김 ${randomUUID().slice(0, 4)}` });
    const r = await room();
    ok(await api.request('PUT', `/api/rooms/${r.id}/templates`, owner, { templateIds: [post.id] }));
    const w = await writer(r.id);
    await tool(w.run_token, 'template_propose', {
      request_id: randomUUID(),
      template_id: post.id,
      base_n: 1,
      guide: '새 안내',
      reason: '시험',
    });
    ok(
      await api.request('POST', `/api/templates/${post.id}/versions`, owner, {
        baseN: 1,
        guide: '관리자가 먼저',
      }),
    );
    const p = ok(await api.get(`/api/templates/${post.id}`, owner)).proposals[0];
    const moved = await api.request('POST', `/api/template-proposals/${p.id}/accept`, owner, {
      version: p.version,
    });
    assert.equal(moved.status, 409);
    assert.match(moved.text, /template_moved/);
    ok(
      await api.request('POST', `/api/template-proposals/${p.id}/reject`, owner, {
        version: p.version,
      }),
    );
  });
});
