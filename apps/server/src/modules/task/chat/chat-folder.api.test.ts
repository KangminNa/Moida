import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';

// 작업 폴더 (L1 2026-12-20, docs/허브.md 5k장): 대화가 고른 컴퓨터의 폴더 하나에서 앱의 Moda가 일한다.
// 서버를 고른 대화엔 둘 수 없고(work_dir_needs_hub), 사람이 준 파일 쓰기 권한이 덮어야 한다(work_dir_not_granted).
// 컴퓨터를 바꾸면 폴더는 비고, 폴더 목록은 최근 쓴 것 + 받은 권한

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let hub: TestHub;
let hubId: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const open = (body: Json) =>
  api.request('POST', '/api/chats', owner, {
    requestId: randomUUID(),
    message: '고쳐 줘',
    ...body,
  });

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  hub = await TestHub.ready(api, await TestHub.device(api, owner, 'folder 노트북'), {
    name: '폴더 노트북',
  });
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '폴더 노트북')?.id;
  assert.ok(hubId);
  const grant = (target: string, mode: string) =>
    api.request('POST', `/api/hubs/${hubId}/grants`, owner, { hand: 'files', target, mode });
  ok(await grant('/Users/me/code', 'write'), 201);
  ok(await grant('/Users/me/docs', 'read'), 201);
});

after(() => {
  hub.close();
  return api.close();
});

describe('작업 폴더 (chats.workDir, api/hubs/:id/folders)', () => {
  test('방문자는 폴더 목록을 읽지 못한다', async () => {
    const res = await api.request('GET', `/api/hubs/${hubId}/folders`, TestUser.visitor);
    assert.equal(res.status, 403);
  });

  test('서버를 고른 대화엔 폴더를 둘 수 없다 (422 work_dir_needs_hub)', async () => {
    const res = await open({ workDir: '/Users/me/code/app' });
    assert.equal(res.status, 422, res.text);
    assert.equal(res.json().reason, 'work_dir_needs_hub');
  });

  test('쓰기 권한이 없는 폴더는 422 work_dir_not_granted, 읽기만 받은 폴더도 같다', async () => {
    for (const workDir of ['/Users/me/other', '/Users/me/docs/a', '/Users/me/code/../x']) {
      const res = await open({ target: hubId, workDir });
      assert.equal(res.status, 422, res.text);
      assert.ok(['work_dir_not_granted', 'work_dir_invalid'].includes(res.json().reason as string));
    }
  });

  test('권한 안의 폴더는 다듬어 둔다. 컴퓨터를 바꾸면 비고, null로 뺀다', async () => {
    const made = ok(await open({ target: hubId, workDir: '\\Users\\me\\code\\app\\' }), 201);
    assert.equal(made.workDir, '/Users/me/code/app');
    const moved = ok(
      await api.request('PATCH', `/api/chats/${made.id}`, owner, {
        version: made.version,
        target: 'server',
      }),
    );
    assert.equal(moved.workDir, null);
    const back = ok(
      await api.request('PATCH', `/api/chats/${made.id}`, owner, {
        version: moved.version,
        target: hubId,
        workDir: '/Users/me/code',
      }),
    );
    assert.equal(back.workDir, '/Users/me/code');
    const cleared = ok(
      await api.request('PATCH', `/api/chats/${made.id}`, owner, {
        version: back.version,
        workDir: null,
      }),
    );
    assert.equal(cleared.workDir, null);
    assert.equal(cleared.targetHubId, hubId);
  });

  test('폴더 목록: 최근 쓴 폴더가 먼저, 그다음 받은 권한', async () => {
    ok(await open({ target: hubId, workDir: '/Users/me/code/site' }), 201);
    const { folders, anyWrite } = ok(await api.get(`/api/hubs/${hubId}/folders`, owner));
    assert.equal(anyWrite, false);
    assert.deepEqual(folders[0], {
      path: '/Users/me/code/site',
      name: 'site',
      granted: 'write',
      recentAt: folders[0].recentAt,
      same: null,
    });
    const paths = (folders as Json[]).map((f) => f.path);
    assert.ok(paths.includes('/Users/me/code'));
    assert.equal((folders as Json[]).find((f) => f.path === '/Users/me/docs')?.granted, 'read');
  });

  test('없는 컴퓨터의 폴더 목록은 404', async () => {
    const res = await api.get(`/api/hubs/${randomUUID()}/folders`, owner);
    assert.equal(res.status, 404);
  });
});
