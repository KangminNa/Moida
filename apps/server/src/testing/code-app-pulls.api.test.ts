import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { OutboxWorker } from '../modules/platform';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { type Computer, call, computer } from './share-pair';

// Moida 앱에서 여는 PR (2026-12-29, docs/허브.md 5d-4). GitHub는 테스트용 REST(fake-forge), 앱은 테스트용 허브다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;
interface FakeForge {
  url: string;
  repos: Json[];
  opened: Json[];
  branches: Map<string, string>;
  start(): Promise<string>;
  stop(): Promise<void>;
}

const PULLS = '/api/p/code-github/app/pulls';
const TOKEN = 'github_app_only_0123456789';
const mark = randomUUID().slice(0, 6);
const newSha = () => randomUUID().replaceAll('-', '').padEnd(40, '0');

let api: ApiClient;
let owner: TestUser;
let pc: Computer;
let other: Computer;
let theirs: Computer;
let forge: FakeForge;
let moda: string;
let chatId: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}
const post = (path: string, body: Json = {}) => api.request('POST', path, owner, body);
/** 앱 기기의 토큰으로 부른다 */
const by = (token: string, method: string, path: string, body?: Json) =>
  api.request(method, path, TestUser.visitor, body, { authorization: `Bearer ${token}` });
const open = (token: string, over: Json = {}) =>
  by(token, 'POST', PULLS, {
    chatId,
    repo: `me/app-${mark}`,
    branch: `moida/${mark}`,
    title: '0원 환불 막기',
    body: '설명',
    follow: false,
    ...over,
  });
const look = (token: string, branch = `moida/${mark}`, repo = `me/app-${mark}`) =>
  by(
    token,
    'GET',
    `${PULLS}?repo=${encodeURIComponent(repo)}&branch=${encodeURIComponent(branch)}`,
  );

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  const loaded = require(resolve(process.cwd(), '../../plugins/code-github/server/fake-forge')) as {
    FakeForge: new (token: string) => FakeForge;
  };
  forge = new loaded.FakeForge(TOKEN);
  await forge.start();
  forge.repos.push({
    full_name: `me/app-${mark}`,
    html_url: `https://github.com/me/app-${mark}`,
    default_branch: 'main',
    private: true,
  });
  forge.branches.set(`moida/${mark}`, newSha());
  ok(await post('/api/plugins/code-github/enable'));
  ok(
    await api.request('PUT', '/api/plugins/code-github/settings', owner, {
      values: { apiUrl: forge.url },
    }),
  );
  const { user: member } = await api.joinMember(owner, `민지 ${mark}`);
  pc = await computer(api, owner, `앱 PR ${mark}`);
  other = await computer(api, owner, `다른 PC ${mark}`);
  theirs = await computer(api, member, `민지 PC ${mark}`);
  ok(
    await post(`/api/hubs/${pc.id}/grants`, { hand: 'files', target: '/work', mode: 'write' }),
    201,
  );
  const chat = ok(
    await post('/api/chats', {
      requestId: randomUUID(),
      message: `고쳐 줘 ${mark}`,
      target: pc.id,
      workDir: `/work/${mark}`,
    }),
    201,
  );
  chatId = String(chat.id);
  const worker = api.service(OutboxWorker);
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
  const { jobs } = await call(api, pc.token, 'next_jobs', {
    tools: ['claude'],
    own_logins: ['claude'],
    wait_seconds: 0,
    limit: 10,
  });
  moda = (jobs as Json[]).find((j) => j.task.payload?.chat?.chatId === chatId)?.run_token;
  assert.ok(moda);
});
after(async () => {
  // 다음 테스트 파일이 같은 DB에서 GitHub MCP를 스스로 더한다
  const { tools } = ok(await api.get('/api/external-tools', owner));
  for (const { id, url, version } of tools as Json[])
    if (String(url).startsWith('https://api.githubcopilot.com/'))
      assert.equal((await post(`/api/external-tools/${id}/delete`, { version })).status, 204);
  for (const { link } of [pc, other, theirs]) link.close();
  await forge.stop();
  await api.close();
});

describe('Moida 앱에서 PR 열기', () => {
  test('토큰이 없으면 까닭을 알리고 아무것도 등록하지 않는다', async () => {
    const res = await open(pc.token);
    assert.equal(res.status, 422, res.text);
    assert.equal((res.json() as Json).reason, 'code_credential');
    assert.deepEqual(ok(await look(pc.token)), { pull: null, base: null });
  });

  test('등록하지 않은 저장소는 등록하고 PR을 연다. 두 번 눌러도 하나다', async () => {
    const { tools } = ok(await api.get('/api/external-tools', owner));
    const github =
      (tools as Json[]).find((t) => String(t.url).startsWith('https://api.githubcopilot.com/')) ??
      ok(await post('/api/external-tools/presets/github', { requestId: randomUUID() }), 201);
    ok(
      await post(`/api/external-tools/${github.id}/secret`, {
        version: github.version,
        secret: `Bearer ${TOKEN}`,
      }),
    );
    const first = ok(await open(pc.token));
    assert.equal(first.base, 'main');
    const { pull } = first;
    assert.deepEqual(
      [pull.title, pull.status, pull.follow.on, pull.follow.chatId],
      ['0원 환불 막기', 'open', false, chatId],
    );
    const again = ok(await open(pc.token));
    assert.deepEqual([again.pull.id, again.pull.version], [pull.id, pull.version]);
    assert.equal(forge.opened.length, 1);
    assert.equal(ok(await look(pc.token)).pull.number, pull.number);
  });

  test('새 커밋을 올린 뒤 부르면 같은 PR의 커밋이 바뀐다', async () => {
    const sha = newSha();
    forge.branches.set(`moida/${mark}`, sha);
    const { pull } = ok(await open(pc.token));
    assert.deepEqual([pull.headSha, forge.opened.length], [sha, 1]);
  });

  test('CI 이어 고치기를 켜고 끈다', async () => {
    const { pull } = ok(await look(pc.token));
    const turn = (token: string, follow: boolean) =>
      by(token, 'PATCH', `${PULLS}/${pull.id}`, { chatId, follow });
    assert.equal(ok(await turn(pc.token, true)).follow.on, true);
    assert.equal((await turn(other.token, false)).status, 422);
    assert.equal(ok(await turn(pc.token, false)).follow.on, false);
  });

  test('다른 컴퓨터의 작업 · 기준 브랜치 · 볼 수 없는 저장소는 열지 않는다', async () => {
    const code = async (token: string, over: Json = {}) => {
      const res = await open(token, over);
      assert.equal(res.status, 422, res.text);
      return (res.json() as Json).reason;
    };
    assert.equal(await code(other.token), 'other_chat');
    assert.equal(await code(pc.token, { branch: 'main' }), 'base_branch');
    assert.equal(await code(pc.token, { repo: 'me/nowhere' }), 'forge_refused');
    assert.equal(forge.opened.length, 1);
  });

  test('팀원의 앱 · Moda의 작업 토큰 · 로그인하지 않은 사람은 쓰지 못한다', async () => {
    for (const token of [theirs.token, moda, 'nope']) {
      assert.equal((await open(token)).status, 403);
      assert.equal((await look(token)).status, 403);
    }
    const res = await api.mcp(moda, 'tools/list');
    const names = ((res.json() as Json).result.tools as Json[]).map((t) => t.name);
    assert.deepEqual(
      names.filter((n) => /pull_open|app_pull/.test(n)),
      [],
    );
  });

  test('가져온 저장소를 등록하면 프로젝트가 하나 생기고 다시 불러도 그것이다', async () => {
    const add = (token: string, repo = `me/app-${mark}`) =>
      by(token, 'POST', '/api/p/code-github/app/repos', { repo });
    const first = ok(await add(pc.token));
    assert.equal(first.created, true);
    const again = ok(await add(other.token));
    assert.deepEqual(again, { ...first, created: false });
    const project = ok(await api.get(`/api/projects/${first.projectId}`, owner));
    assert.equal(project.name ?? project.project?.name, `app-${mark}`);
    // 서버의 토큰으로 볼 수 없는 저장소 · 팀원의 앱 · Moda의 작업 토큰
    const hidden = await add(pc.token, 'me/nowhere');
    assert.deepEqual([hidden.status, (hidden.json() as Json).reason], [422, 'forge_refused']);
    for (const token of [theirs.token, moda, 'nope']) assert.equal((await add(token)).status, 403);
  });

  test('앱 기기의 토큰은 관리자의 경로에서는 방문자다', async () => {
    const res = await by(pc.token, 'GET', '/api/p/code-github/pulls');
    assert.equal(res.status, 403);
  });
});
