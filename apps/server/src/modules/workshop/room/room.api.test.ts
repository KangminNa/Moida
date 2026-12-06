import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { MemberSite } from '../../../testing/member-site';
import { OutboxWorker } from '../../platform';

// 작업 (docs/작업장.md 12.4 · 17장): 관리자만 만들고 고치고 보관한다. 종류(design · code · browser)는 만들 때 정하고 바꾸지 않는다.
// 방문자 · 회원은 관리 길에 닿지 않는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: MemberSite;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await MemberSite.open(api, owner);
});
after(() => api.close());

describe('작업', () => {
  test('만들기: 종류 · 이름, 같은 requestId는 처음 것', async () => {
    const requestId = randomUUID();
    const body = { requestId, kind: 'design', name: '  봄 소식  ', goal: '봄 글 셋' };
    const made = ok(await api.request('POST', '/api/rooms', owner, body), 201);
    assert.equal(made.kind, 'design');
    assert.equal(made.name, '봄 소식');
    assert.equal(made.archived, false);
    const again = ok(await api.request('POST', '/api/rooms', owner, body), 201);
    assert.equal(again.id, made.id);
    const list = ok(await api.get('/api/rooms', owner));
    assert.ok((list.items as Json[]).some((r) => r.id === made.id));
  });

  test('틀린 종류 · 빈 이름 · 없는 프로젝트', async () => {
    const bad = await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'video',
      name: '영상',
    });
    assert.equal(bad.status, 422, bad.text);
    assert.equal(bad.json().reason, 'room_kind');
    // 글 작업(blog)은 C부터 새로 만들지 않는다 (있던 것은 그대로)
    const blog = await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'blog',
      name: '봄 글',
    });
    assert.equal(blog.status, 422, blog.text);
    assert.equal(blog.json().reason, 'room_kind');
    const empty = await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'design',
    });
    assert.equal(empty.status, 400, empty.text);
    const ghost = await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'design',
      name: '시안',
      projectId: randomUUID(),
    });
    assert.equal(ghost.status, 404, ghost.text);
  });

  test('고치기 · 보관: version이 낡으면 409, 종류는 바뀌지 않는다', async () => {
    const made = ok(
      await api.request('POST', '/api/rooms', owner, {
        requestId: randomUUID(),
        kind: 'design',
        name: '시안',
      }),
      201,
    );
    const edited = ok(
      await api.request('PATCH', `/api/rooms/${made.id}`, owner, {
        version: made.version,
        name: '첫 화면 시안',
        kind: 'blog',
        archived: true,
      }),
    );
    assert.equal(edited.name, '첫 화면 시안');
    assert.equal(edited.kind, 'design');
    assert.equal(edited.archived, true);
    const stale = await api.request('PATCH', `/api/rooms/${made.id}`, owner, {
      version: made.version,
      name: '늦은 이름',
    });
    assert.equal(stale.status, 409, stale.text);
    const one = ok(await api.get(`/api/rooms/${made.id}`, owner));
    assert.equal(one.room.name, '첫 화면 시안');
    assert.deepEqual(one.grants, []);
    assert.equal(one.joinLink, null);
  });

  test('방문자 · 회원은 닿지 않는다', async () => {
    const member = await site.reader(`Room${randomUUID().slice(0, 6)}`);
    for (const who of [TestUser.visitor, member]) {
      assert.ok([401, 403].includes((await api.get('/api/rooms', who)).status));
      const res = await api.request('POST', '/api/rooms', who, {
        requestId: randomUUID(),
        kind: 'design',
        name: '몰래',
      });
      assert.ok([401, 403].includes(res.status), res.text);
    }
  });

  test('코드 작업: 저장소가 있는 프로젝트에만, 만들면 그 프로젝트에 일감 하나', async () => {
    const plain = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        kind: 'plain',
        name: '메모',
        slug: `memo-${randomUUID().slice(0, 6)}`,
      }),
      201,
    );
    const none = await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'code',
      name: '로그인 고치기',
      projectId: plain.id,
    });
    assert.equal(none.status, 422, none.text);
    assert.equal(none.json().reason, 'room_project');
    const loose = await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'code',
      name: '프로젝트 없음',
    });
    assert.equal(loose.status, 422, loose.text);
    const repo = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        kind: 'repo',
        name: '쇼핑몰',
        slug: `shop-${randomUUID().slice(0, 6)}`,
        repoId: randomUUID(),
      }),
      201,
    );
    const made = ok(
      await api.request('POST', '/api/rooms', owner, {
        requestId: randomUUID(),
        kind: 'code',
        name: '로그인 고치기',
        goal: '세션이 끊기지 않게',
        projectId: repo.id,
      }),
      201,
    );
    assert.equal(made.kind, 'code');
    const worker = api.service(OutboxWorker);
    for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
    assert.equal(await api.unprocessed('task.work_item.requested'), 0);
    const items = ok(await api.get(`/api/projects/${repo.id}/work-items`, owner)).items as Json[];
    const mine = items.filter((w) => w.title === '로그인 고치기');
    assert.equal(mine.length, 1);
    assert.equal(mine[0]?.description, '세션이 끊기지 않게');
  });

  test('브라우저 작업은 사이트를 갖고, 다른 종류는 갖지 못한다', async () => {
    const siteId = randomUUID();
    const made = ok(
      await api.request('POST', '/api/rooms', owner, {
        requestId: randomUUID(),
        kind: 'browser',
        name: '가격 살피기',
        siteId,
      }),
      201,
    );
    assert.equal(made.kind, 'browser');
    assert.equal(made.siteId, siteId);
    const wrong = await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'design',
      name: '시안',
      siteId,
    });
    assert.equal(wrong.status, 422, wrong.text);
    assert.equal(wrong.json().reason, 'room_site');
  });
});
