import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { Database } from '../../platform';

// 허브와 파일 주고받기 (H3b 2026-12-17, docs/허브.md 8i장).
// 허브 앱은 도는 스크립트에서만 HTTP로 올리고(POST api/hub/transfers), 자기 허브로 내려보낸 것만 받는다(GET).
// Moda(작업 토큰)는 hub_file로 보고, hub_file_keep으로 파일 메뉴에 남기고, hub_file_offer로 내려보낼 파일을 고른다.
// 기기 토큰은 이 경로에서만 REST 요청자가 되고, 작업 토큰 · 쿠키(관리자)는 여기서 허브 앱이 아니다 (403)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let runToken: string;
let hub: TestHub;
let hubId: string;
let hubToken: string;
let scriptId: string;
const mark = randomUUID().slice(0, 8);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('그림'),
]);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(
  token: string,
  name: string,
  args: Json,
): Promise<{ ok: boolean; body: Json; raw: Json }> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const json = res.json();
  if (json.error) return { ok: false, body: { text: JSON.stringify(json.error) }, raw: json };
  const result = json.result as { isError?: boolean; structuredContent?: Json; content: Json[] };
  if (result.isError)
    return { ok: false, body: { text: result.content[0]?.text ?? '' }, raw: json };
  return { ok: true, body: result.structuredContent ?? {}, raw: json };
}

async function lease(token: string, chat: string): Promise<Json> {
  for (let round = 0; round < 20; round++) {
    const { body } = await tool(token, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
    });
    const jobs = (body.jobs ?? []) as Json[];
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chat);
    if (mine) return mine;
    if (jobs.length === 0) break;
  }
  throw new Error('빌린 일이 없다');
}

/** 허브 앱처럼 올린다 */
function put(
  script: string,
  name: string,
  body: Buffer,
  headers: Record<string, string> = { authorization: `Bearer ${hubToken}` },
) {
  const query = new URLSearchParams({ script, name });
  return fetch(`${api.baseUrl}/api/hub/transfers?${query}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', ...headers },
    body,
  });
}

/** 도는 스크립트 하나 (files 손) */
async function openScript(): Promise<string> {
  const sent = await tool(runToken, 'hub_run', {
    hub_id: hubId,
    request_id: randomUUID(),
    wait_seconds: 0,
    script: {
      goal: '보고서 가져오기',
      scope: { hands: ['files'], folders: ['/home/me/docs'] },
      steps: [{ kind: 'exact', hand: 'files', verb: 'send', args: { path: '/home/me/docs/a.md' } }],
    },
  });
  assert.ok(sent.ok, sent.body.text);
  await hub.next('script');
  return String(sent.body.id);
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  const runner = (await api.runnerDevice(owner, 'transfer-runner')).token;
  const chat = ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '파일 옮기기',
    }),
    201,
  );
  runToken = String((await lease(runner, String(chat.id))).run_token);
  hubToken = await TestHub.device(api, owner, `transfer 노트북 ${mark}`);
  hub = await TestHub.ready(api, hubToken, { name: `옮기는 노트북 ${mark}` });
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === `옮기는 노트북 ${mark}`)?.id;
  ok(
    await api.request('POST', `/api/hubs/${hubId}/grants`, owner, {
      hand: 'files',
      target: '/home/me/docs',
      mode: 'write',
    }),
    201,
  );
  await hub.next('grants');
  scriptId = await openScript();
});

after(() => {
  hub.close();
  return api.close();
});

describe('허브 올리기 (POST api/hub/transfers)', () => {
  test('허브 앱만: 방문자 · 관리자 · 작업 토큰 · 다른 기기는 403', async () => {
    const body = Buffer.from('a');
    assert.equal((await put(scriptId, 'a.txt', body, {})).status, 403);
    assert.equal((await put(scriptId, 'a.txt', body, { cookie: owner.header })).status, 403);
    assert.equal(
      (await put(scriptId, 'a.txt', body, { authorization: `Bearer ${runToken}` })).status,
      403,
    );
    const writer = await api.writeDevice(owner, `transfer-writer-${mark}`);
    assert.equal(
      (await put(scriptId, 'a.txt', body, { authorization: `Bearer ${writer}` })).status,
      403,
    );
  });

  test('모르는 스크립트 · 다른 허브의 스크립트는 409 script_ended, 해시가 다르면 422', async () => {
    const unknown = await put(randomUUID(), 'a.txt', Buffer.from('a'));
    assert.equal(unknown.status, 409);
    assert.match(await unknown.text(), /script_ended/);
    const other = await TestHub.device(api, owner, `transfer 다른 ${mark}`);
    const foreign = await put(scriptId, 'a.txt', Buffer.from('a'), {
      authorization: `Bearer ${other}`,
    });
    assert.equal(foreign.status, 409);
    const wrong = await put(scriptId, 'a.txt', Buffer.from('a'), {
      authorization: `Bearer ${hubToken}`,
      'x-sha256': createHash('sha256').update('b').digest('hex'),
    });
    assert.equal(wrong.status, 422);
  });

  test('올린 글 파일은 hub_file로 글, 그림은 그림으로 본다. 경로는 떼고 이름만', async () => {
    const text = Buffer.from(`# 보고서 ${mark}`);
    const res = await put(scriptId, '/home/me/docs/report.md', text, {
      authorization: `Bearer ${hubToken}`,
      'x-sha256': createHash('sha256').update(text).digest('hex'),
    });
    assert.equal(res.status, 201, await res.clone().text());
    const up = (await res.json()) as Json;
    assert.deepEqual(
      [up.name, up.direction, up.size, up.mime],
      ['report.md', 'up', text.length, 'text/markdown'],
    );
    const read = await tool(runToken, 'hub_file', { transfer_id: up.transferId });
    assert.ok(read.ok, read.body.text);
    assert.equal(read.body.text, `# 보고서 ${mark}`);

    const pic = (await (await put(scriptId, 'shot.png', PNG)).json()) as Json;
    const seen = await tool(runToken, 'hub_file', { transfer_id: pic.transferId });
    assert.deepEqual([seen.body.image, seen.body.text], [true, null]);
    const content = seen.raw.result.content as Json[];
    assert.ok(content.some((c) => c.type === 'image' && c.mimeType === 'image/png'));

    const blob = (await (await put(scriptId, 'data.bin', Buffer.from([0, 1, 2]))).json()) as Json;
    const info = await tool(runToken, 'hub_file', { transfer_id: blob.transferId });
    assert.equal(info.body.reason, 'not_text');
    assert.equal((await tool(hubToken, 'hub_file', { transfer_id: up.transferId })).ok, false);
  });

  test('hub_file_keep: 파일 메뉴에 Moda의 파일로 남긴다. 같은 request_id는 같은 파일', async () => {
    const up = (await (
      await put(scriptId, `keep-${mark}.txt`, Buffer.from('남길 것'))
    ).json()) as Json;
    const requestId = randomUUID();
    const kept = await tool(runToken, 'hub_file_keep', {
      request_id: requestId,
      transfer_id: up.transferId,
    });
    assert.ok(kept.ok, kept.body.text);
    assert.deepEqual([kept.body.name, kept.body.kind], [`keep-${mark}.txt`, 'blob']);
    const again = await tool(runToken, 'hub_file_keep', {
      request_id: requestId,
      transfer_id: up.transferId,
    });
    assert.equal(again.body.id, kept.body.id);
    const file = ok(await api.get(`/api/drive/files/${kept.body.id}`, owner));
    assert.equal(file.file.name, `keep-${mark}.txt`);
    const taken = await tool(runToken, 'hub_file_keep', {
      request_id: randomUUID(),
      transfer_id: up.transferId,
    });
    assert.match(taken.body.text, /name_taken/);
  });

  test('다른 사람의 컴퓨터가 올린 파일은 보지도 남기지도 못한다', async () => {
    const res = await put(scriptId, `other-${mark}.txt`, Buffer.from('남의 것'));
    const { transferId } = (await res.json()) as Json;
    const minji = await api.joinMember(owner, '민지');
    const { sql } = api.service(Database);
    await sql`UPDATE hub.hubs SET owner_id = ${minji.id} WHERE id = ${hubId}`;
    try {
      const args = { transfer_id: transferId };
      assert.match((await tool(runToken, 'hub_file', args)).body.text, /not_found/);
      const kept = await tool(runToken, 'hub_file_keep', { ...args, request_id: randomUUID() });
      assert.equal(kept.ok, false);
      assert.match(kept.body.text, /not_found/);
    } finally {
      await sql`UPDATE hub.hubs SET owner_id = NULL WHERE id = ${hubId}`;
    }
  });
});

describe('허브로 내려보내기 (hub_file_offer · GET api/hub/transfers/:id)', () => {
  test('고른 파일은 그 허브만 받는다. 해시 머리글로 맞춰 본다', async () => {
    const query = new URLSearchParams({ name: `내려갈 ${mark}.txt`, requestId: randomUUID() });
    const res = await fetch(`${api.baseUrl}/api/drive/files?${query}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', cookie: owner.header },
      body: Buffer.from('받을 내용'),
    });
    const drive = (await res.json()) as Json;
    const requestId = randomUUID();
    const offered = await tool(runToken, 'hub_file_offer', {
      request_id: requestId,
      hub_id: hubId,
      drive_file_id: drive.id,
    });
    assert.ok(offered.ok, offered.body.text);
    assert.equal(offered.body.direction, 'down');
    const again = await tool(runToken, 'hub_file_offer', {
      request_id: requestId,
      hub_id: hubId,
      drive_file_id: drive.id,
    });
    assert.equal(again.body.transferId, offered.body.transferId);

    const url = `${api.baseUrl}/api/hub/transfers/${offered.body.transferId}`;
    const got = await fetch(url, { headers: { authorization: `Bearer ${hubToken}` } });
    assert.equal(got.status, 200);
    const bytes = Buffer.from(await got.arrayBuffer());
    assert.equal(bytes.toString('utf8'), '받을 내용');
    assert.equal(got.headers.get('x-sha256'), createHash('sha256').update(bytes).digest('hex'));

    const other = await TestHub.device(api, owner, `transfer 남 ${mark}`);
    assert.equal((await fetch(url, { headers: { authorization: `Bearer ${other}` } })).status, 404);
    assert.equal(
      (await fetch(url, { headers: { authorization: `Bearer ${runToken}` } })).status,
      403,
    );
    assert.equal(
      (await api.get(`/api/hub/transfers/${offered.body.transferId}`, owner)).status,
      403,
    );
  });

  test('스크립트가 끝나면 더 올리지 못한다 (409 script_ended)', async () => {
    const id = await openScript();
    hub.send('event', { scriptId: id, kind: 'script.end', data: { status: 'done' } });
    await tool(runToken, 'hub_status', { script_id: id, wait_seconds: 5 });
    const late = await put(id, 'late.txt', Buffer.from('늦음'));
    assert.equal(late.status, 409);
  });
});

describe('오래 도는 명령 (state.procs · POST api/hubs/:id/procs/:procId/stop)', () => {
  test('허브가 알린 목록이 보이고, 관리자만 멈추기를 보낸다', async () => {
    hub.send('state', {
      l2: { ready: true, model: 'claude-haiku' },
      procs: [
        { id: 'p1', name: '개발 서버', command: 'pnpm dev', startedAt: '2026-12-17T09:00:00.000Z' },
      ],
    });
    let procs: Json[] = [];
    for (let i = 0; i < 20 && procs.length === 0; i++) {
      procs = ok(await api.get(`/api/hubs/${hubId}`, owner)).procs;
      if (procs.length === 0) await new Promise((r) => setTimeout(r, 50));
    }
    assert.deepEqual(
      procs.map((p) => p.name),
      ['개발 서버'],
    );
    assert.equal((await api.request('POST', `/api/hubs/${hubId}/procs/p1/stop`)).status, 403);
    ok(await api.request('POST', `/api/hubs/${hubId}/procs/p1/stop`, owner));
    assert.equal((await hub.next('proc.stop')).data.procId, 'p1');
    assert.equal(
      (await api.request('POST', `/api/hubs/${hubId}/procs/a%20b/stop`, owner)).status,
      400,
    );
  });
});
