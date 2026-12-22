import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';

// 코드 화면 (O3 2026-12-22, docs/허브.md 5o): 서버는 권한을 보고 앱에 묻기만 한다. 되돌리기는 Moda가 쉴 때만. 관리자만

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

const DIR = '/Users/me/code/app';
const SHA = 'b'.repeat(64);

let api: ApiClient;
let owner: TestUser;
let hub: TestHub;
let token: string;
let hubId: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const at = (path: string, query: Json = {}) =>
  `/api/hubs/${hubId}/${path}?${new URLSearchParams({ dir: DIR, ...query })}`;
const why = (res: ApiResult) => [res.status, res.json().reason];

/** 앱이 다음 물음에 답한다 */
const answer = async (value: Json | null, refused: string | null = null): Promise<Json> => {
  const ask = await hub.next('code.ask');
  hub.send('code.state', { re: ask.id, refused, message: null, value });
  return ask.data;
};

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  token = await TestHub.device(api, owner, 'code 노트북');
  hub = await TestHub.ready(api, token, { name: '코드 노트북' });
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '코드 노트북')?.id;
  const grants: [string, string][] = [
    ['/Users/me/code', 'write'],
    ['/Users/me/notes', 'read'],
  ];
  for (const [target, mode] of grants)
    ok(
      await api.request('POST', `/api/hubs/${hubId}/grants`, owner, {
        hand: 'files',
        target,
        mode,
      }),
      201,
    );
});

after(() => {
  hub.close();
  return api.close();
});

describe('코드 화면 (api/hubs/:id/changes · tree · file)', () => {
  test('방문자 · write 기기는 보지도 고치지도 못한다', async () => {
    const device = { authorization: `Bearer ${await api.writeDevice(owner, 'code write 기기')}` };
    const calls: [string, string, Json?][] = [
      ['GET', at('changes')],
      ['GET', at('changes/file', { path: 'a.ts' })],
      ['GET', at('tree')],
      ['GET', at('file', { path: 'a.ts' })],
      ['PUT', `/api/hubs/${hubId}/file`, { dir: DIR, path: 'a.ts', sha: SHA, text: '' }],
      ['POST', `/api/hubs/${hubId}/changes/discard`, { dir: DIR, paths: ['a.ts'] }],
      ['GET', at('ship')],
      ['POST', `/api/hubs/${hubId}/commit`, { dir: DIR, paths: ['a.ts'], message: 'x' }],
      ['POST', `/api/hubs/${hubId}/push`, { dir: DIR }],
    ];
    for (const headers of [{}, device])
      for (const [method, path, body] of calls) {
        const res = await api.request(method, path, TestUser.visitor, body, headers);
        assert.ok([401, 403].includes(res.status), `${method} ${path} ${res.text}`);
      }
  });

  test('쓰기 권한이 덮는 폴더만 묻는다', async () => {
    for (const dir of ['/etc', '/Users/me/notes', '/Users/me/code2'])
      assert.deepEqual(why(await api.get(at('changes', { dir }), owner)), [
        422,
        'work_dir_not_granted',
      ]);
    assert.equal((await api.get(at('changes', { since: 'main' }), owner)).status, 400);
  });

  test('읽기: 앱의 답을 그대로 보인다. 빈 파일도', async () => {
    const files = [{ path: 'src/a.ts', kind: 'modified', plus: 1, minus: 0, secret: false }];
    const since = 'a'.repeat(40);
    const changes = api.get(at('changes', { since }), owner);
    const asked = await answer({ branch: 'main', files, more: false });
    assert.deepEqual([asked.op, asked.dir, asked.since], ['changes', DIR, since]);
    assert.deepEqual(ok(await changes), { branch: 'main', files, more: false, working: false });

    const pair = api.get(at('changes/file', { path: 'src/a.ts' }), owner);
    const before = { text: '', sha: SHA, why: null };
    const gone = { text: null, sha: null, why: 'missing' };
    await answer({ before, after: gone });
    assert.deepEqual(ok(await pair), { path: 'src/a.ts', before, after: gone });

    const tree = api.get(at('tree', { find: '이름' }), owner);
    const entries = [{ path: '이름.ts', type: 'file', secret: false }];
    assert.equal((await answer({ entries, more: true })).find, '이름');
    assert.deepEqual(ok(await tree), { entries, more: true });

    const file = api.get(at('file', { path: '.env' }), owner);
    const secret = { text: null, sha: null, why: 'secret_file' };
    await answer({ file: secret });
    assert.deepEqual(ok(await file), { path: '.env', ...secret });
  });

  test('큰 파일의 앞뒤도 받는다 (256KB씩 둘)', async () => {
    const side = { text: '"가\n'.repeat(50_000), sha: SHA, why: null };
    const pair = api.get(at('changes/file', { path: 'big.txt' }), owner);
    await answer({ before: side, after: side });
    assert.equal(ok(await pair).after.text.length, side.text.length);
  });

  test('저장: 본 내용의 sha와 함께 보내고, 그사이 바뀌었으면 409', async () => {
    const body = { dir: DIR, path: 'src/a.ts', sha: SHA, text: '' };
    const saving = api.request('PUT', `/api/hubs/${hubId}/file`, owner, body);
    const asked = await answer({ file: { text: '', sha: 'c'.repeat(64), why: null } });
    assert.deepEqual([asked.op, asked.sha, asked.text], ['save', SHA, '']);
    assert.equal(ok(await saving).sha, 'c'.repeat(64));
    const late = api.request('PUT', `/api/hubs/${hubId}/file`, owner, body);
    await answer(null, 'file_changed');
    assert.deepEqual(why(await late), [409, 'file_changed']);
    const secret = api.request('PUT', `/api/hubs/${hubId}/file`, owner, { ...body, path: '.env' });
    await answer(null, 'secret_file');
    assert.deepEqual(why(await secret), [422, 'secret_file']);
  });

  test('되돌리기: Moda가 그 폴더에서 일하는 중이면 409, 쉬면 앱이 하고 남은 것을 준다', async () => {
    const discard = () =>
      api.request('POST', `/api/hubs/${hubId}/changes/discard`, owner, {
        dir: DIR,
        paths: ['a.ts'],
      });
    ok(
      await api.request('PUT', '/api/ai/claude/token', owner, {
        token: `sk-ant-oat01-${randomUUID()}`,
      }),
    );
    const body = {
      requestId: randomUUID(),
      message: '고쳐 줘',
      target: hubId,
      workDir: `${DIR}/src`,
    };
    const chat = ok(await api.request('POST', '/api/chats', owner, body), 201);
    const args = { tools: ['claude'], wait_seconds: 0, limit: 1 };
    const leased = await api.mcp(token, 'tools/call', { name: 'next_jobs', arguments: args });
    assert.equal((leased.json() as Json).result.structuredContent.jobs.length, 1, leased.text);
    assert.deepEqual(why(await discard()), [409, 'moda_working']);
    const ships: [string, Json][] = [
      ['commit', { dir: DIR, paths: ['a.ts'], message: 'x' }],
      ['push', { dir: DIR }],
    ];
    for (const [path, asked] of ships) {
      const res = await api.request('POST', `/api/hubs/${hubId}/${path}`, owner, asked);
      assert.deepEqual(why(res), [409, 'moda_working'], path);
    }
    const seeing = api.get(at('changes'), owner);
    await answer({ branch: null, files: [], more: false });
    assert.equal(ok(await seeing).working, true);

    // 줄 메모는 말 하나로 묶어 보낸다 (일하는 중이면 덧붙인 말)
    const notes = [{ path: 'src/a.ts', line: 3, quote: 'const a = 1;', body: '이름을 바꿔 줘' }];
    const sent = ok(
      await api.request('POST', `/api/chats/${chat.id}/messages`, owner, {
        requestId: randomUUID(),
        version: ok(await api.get(`/api/chats/${chat.id}`, owner)).chat.version,
        notes,
      }),
      201,
    );
    assert.match(
      (await api.get(`/api/chats/${chat.id}`, owner)).text,
      /src\/a\.ts:3\\n```\\nconst a = 1;\\n```\\n이름을 바꿔 줘/,
    );
    ok(await api.request('POST', `/api/chats/${chat.id}/stop`, owner, { version: sent.version }));

    const going = discard();
    assert.deepEqual((await answer({ done: true })).paths, ['a.ts']);
    await answer({ branch: 'main', files: [], more: false });
    assert.deepEqual(ok(await going), { branch: 'main', files: [], more: false, working: false });
  });

  test('커밋 · 올리기: 앱에 넘기고 브랜치의 지금을 준다. 거절은 까닭과 함께', async () => {
    const ship = {
      branch: 'moida/1222-ab12',
      head: 'a'.repeat(40),
      subject: '이름을 고침',
      ahead: 1,
      pushed: false,
      repo: { host: 'github.com', name: 'me/app' },
      base: 'main',
    };
    const seeing = api.get(at('ship'), owner);
    assert.equal((await answer({ ship })).op, 'ship');
    assert.deepEqual(ok(await seeing), ship);

    const post = (path: string, body: Json) =>
      api.request('POST', `/api/hubs/${hubId}/${path}`, owner, { dir: DIR, ...body });
    assert.equal((await post('commit', { paths: [], message: 'x' })).status, 400);
    assert.equal((await post('commit', { paths: ['a.ts'] })).status, 400);
    const committing = post('commit', { paths: ['a.ts'], message: '이름을 고침' });
    const asked = await answer({ ship });
    assert.deepEqual([asked.op, asked.paths, asked.text], ['commit', ['a.ts'], '이름을 고침']);
    assert.equal(ok(await committing).ahead, 1);

    const pushed = { ...ship, ahead: 0, pushed: true, repo: { host: '', name: '' } };
    const pushing = post('push', {});
    assert.equal((await answer({ ship: pushed })).op, 'push');
    assert.deepEqual(ok(await pushing), pushed);
    for (const [code, status] of [
      ['default_branch', 422],
      ['push_login', 422],
      ['push_refused', 422],
      ['push_behind', 409],
    ] as const) {
      const refused = post('push', {});
      await answer(null, code);
      assert.deepEqual(why(await refused), [status, code]);
    }
  });

  test('메모도 말도 없으면 400, 다 더해 한도를 넘으면 400', async () => {
    const { chats } = ok(await api.get('/api/chats', owner));
    const chat = (chats as Json[])[0] as Json;
    const send = (more: Json) =>
      api.request('POST', `/api/chats/${chat.id}/messages`, owner, {
        requestId: randomUUID(),
        version: chat.version,
        ...more,
      });
    assert.equal((await send({ notes: [] })).status, 400);
    const long = { path: 'a.ts', line: 1, quote: '', body: '가'.repeat(2000) };
    assert.equal((await send({ notes: [long, long, long, long, long] })).status, 400);
  });

  test('꺼진 컴퓨터는 409 offline', async () => {
    hub.close();
    await hub.closed();
    let res = await api.get(at('tree'), owner);
    for (let i = 0; i < 40 && res.json().reason !== 'offline'; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      res = await api.get(at('tree'), owner);
    }
    assert.deepEqual(why(res), [409, 'offline']);
  });
});
