import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { BlobStore, Database, SystemActor } from '../../platform';

// 코드 작업의 전후 사진 (2026-12-29, docs/허브.md 5d-3장): 앱만 올리고, 대화는 스크립트의 일로 정하고, 사람만 본다. 7일 뒤에는 없다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

const NAME = '화면 노트북';
const JPEG = (tail: string) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tail)]);
const ABOUT = {
  side: 'after',
  path: '/login',
  width: 390,
  height: 844,
  wide: 184,
  status: 200,
  errors: 1,
  blocked: 2,
  more: true,
  note: '버튼이 칸을 넘음',
};

let api: ApiClient;
let owner: TestUser;
let hub: TestHub;
let token: string;
let chatId: string;
let scriptId: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(name: string, args: Json): Promise<Json> {
  const json = (await api.mcp(token, 'tools/call', { name, arguments: args })).json() as Json;
  assert.ok(json.result && !json.result.isError, JSON.stringify(json));
  return json.result.structuredContent;
}

async function lease(chat: string): Promise<Json> {
  for (let i = 0; i < 50; i++) {
    const { jobs } = await tool('next_jobs', { wait_seconds: 0, limit: 10, tools: ['claude'] });
    const mine = (jobs as Json[]).find((j) => j.task.payload?.chat?.chatId === chat);
    if (mine) return mine;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('일이 오지 않았다');
}

const BEARER = () => ({ authorization: `Bearer ${token}` });

/** 앱처럼 올린다 */
function put(
  body: Buffer,
  about: unknown = ABOUT,
  script = scriptId,
  headers: Record<string, string> = BEARER(),
) {
  const query = new URLSearchParams({ script, about: JSON.stringify(about) });
  return fetch(`${api.baseUrl}/api/hub/page-shots?${query}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', ...headers },
    body,
  });
}

const list = async (chat = chatId): Promise<Json[]> =>
  ok(await api.get(`/api/page-shots?chat=${chat}`, owner)).shots;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  const key = { token: `sk-ant-oat01-${randomUUID()}` };
  ok(await api.request('PUT', '/api/ai/claude/token', owner, key));
  token = await TestHub.device(api, owner, NAME);
  hub = await TestHub.ready(api, token, { name: NAME });
  await tool('next_jobs', { wait_seconds: 0, tools: ['claude'] });
  chatId = String(
    (await tool('ask_agent', { request_id: randomUUID(), message: '로그인 화면 고쳐줘' })).id,
  );
  const taskId = String((await lease(chatId)).task.id);
  // 앱이 스스로 돌린 스크립트: 셸 손의 shot 한 단계
  scriptId = randomUUID();
  const args = { proc_id: 'p1a2b', path: '/login', when: 'after' };
  hub.send('script.local', {
    id: scriptId,
    taskId,
    script: {
      goal: '화면 확인 /login',
      scope: { hands: ['shell'], sites: [], apps: [], folders: ['/src/app'] },
      steps: [{ kind: 'exact', hand: 'shell', verb: 'shot', args }],
      limits: { seconds: 110, retries: 0, l2_turns: 0 },
    },
  });
  for (let i = 0; i < 100; i++) {
    if ((await api.get(`/api/hub-scripts/${scriptId}`, owner)).status === 200) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('스크립트가 적히지 않았다');
});

after(() => {
  hub.close();
  return api.close();
});

describe('화면 사진 (api/hub/page-shots · api/page-shots)', () => {
  test('앱이 올리면 그 스크립트의 대화에 보인다', async () => {
    const image = JPEG(randomUUID());
    const res = await put(image);
    assert.equal(res.status, 201, await res.clone().text());
    const { id, createdAt, ...seen } = (await res.json()) as Json;
    assert.ok(createdAt);
    assert.deepEqual(seen, { ...ABOUT, chatId, rivalId: null });
    assert.ok((await list()).some((s) => s.id === id));
    assert.deepEqual(await list(randomUUID()), []);

    const pic = await fetch(`${api.baseUrl}/api/page-shots/${id}/image`, {
      headers: { cookie: owner.header },
    });
    assert.equal(pic.status, 200);
    assert.equal(pic.headers.get('content-type'), 'image/jpeg');
    assert.match(String(pic.headers.get('content-security-policy')), /^sandbox/);
    assert.deepEqual(Buffer.from(await pic.arrayBuffer()), image);
  });

  test('앱만 올리고 사람만 본다', async () => {
    const image = JPEG('a');
    assert.equal((await put(image, ABOUT, scriptId, {})).status, 403);
    assert.equal((await put(image, ABOUT, scriptId, { cookie: owner.header })).status, 403);
    const writer = await api.writeDevice(owner, `shot-writer-${randomUUID().slice(0, 8)}`);
    const other = { authorization: `Bearer ${writer}` };
    assert.equal((await put(image, ABOUT, scriptId, other)).status, 403);
    const read = await fetch(`${api.baseUrl}/api/page-shots?chat=${chatId}`, { headers: BEARER() });
    assert.equal(read.status, 403, '기기 토큰은 올리는 길에서만');
  });

  test('다른 컴퓨터의 스크립트 · 사진이 아닌 것 · 이상한 값은 받지 않는다', async () => {
    const foreign = await TestHub.device(api, owner, '화면 다른 노트북');
    const theirs = await put(JPEG('b'), ABOUT, scriptId, { authorization: `Bearer ${foreign}` });
    assert.equal(theirs.status, 409);
    assert.equal((await put(JPEG('b'), ABOUT, randomUUID())).status, 409);
    const page = await put(Buffer.from('<script>alert(1)</script>'));
    assert.equal(page.status, 422);
    assert.match(await page.text(), /not_image/);
    for (const wrong of [
      { side: 'left' },
      { path: 'login' },
      { width: 0 },
      { note: 'x'.repeat(121) },
    ])
      assert.equal(
        (await put(JPEG('b'), { ...ABOUT, ...wrong })).status,
        400,
        JSON.stringify(wrong),
      );
    assert.equal(
      (await put(Buffer.concat([JPEG('b'), Buffer.alloc(2 * 1024 * 1024)]))).status,
      413,
    );
  });

  test('7일이 지나면 보이지 않고 내용은 청소가 지운다', async () => {
    const { id } = (await (await put(JPEG(randomUUID()))).json()) as Json;
    const db = api.service(Database);
    const [row] = await db.transaction(
      (tx) => tx<{ blob_hash: string }[]>`
        UPDATE hub.page_shots SET expires_at = now() - interval '1 minute' WHERE id = ${id}
        RETURNING blob_hash`,
    );
    assert.ok(!(await list()).some((s) => s.id === id));
    assert.equal((await api.get(`/api/page-shots/${id}/image`, owner)).status, 404);
    const blobs = api.service(BlobStore);
    await blobs.sweep(new SystemActor(), new Date(Date.now() + 60_000));
    assert.equal(await blobs.find(String(row?.blob_hash)), null);
    const [kept] = await list();
    assert.equal((await api.get(`/api/page-shots/${kept?.id}/image`, owner)).status, 200);
  });
});
