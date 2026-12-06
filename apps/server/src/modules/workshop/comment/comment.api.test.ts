import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 댓글 (docs/작업장.md 12.2 · 12.4): 작업 전체나 그 작업의 판 하나에. 지우지 않고 끝냄만, version으로 겹친 끝냄은 409.
// 회원의 권한별 결과는 item.api.test (view는 403, comment는 자기 댓글만 끝냄, edit는 모두)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function roomWithPost(): Promise<[Json, Json]> {
  const room = ok(
    await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'design',
      name: '댓글 작업',
    }),
    201,
  );
  const item = ok(
    await api.request('POST', `/api/rooms/${room.id}/posts`, owner, {
      requestId: randomUUID(),
      title: '글',
      body: '본문',
    }),
    201,
  );
  return [room, item];
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
});
after(() => api.close());

describe('댓글', () => {
  test('방문자는 401, 주인은 판에 달고 끝낸다. 늦은 끝냄은 409', async () => {
    const [room, item] = await roomWithPost();
    const note = { body: ' 둘째 문단 ', itemVersionId: item.versions[0].id, anchor: { p: 2 } };
    const visitor = await api.request(
      'POST',
      `/api/rooms/${room.id}/comments`,
      TestUser.visitor,
      note,
    );
    assert.equal(visitor.status, 401);
    const made = ok(await api.request('POST', `/api/rooms/${room.id}/comments`, owner, note), 201);
    assert.equal(made.body, '둘째 문단');
    assert.equal(made.resolved, false);
    const done = ok(
      await api.request('PATCH', `/api/room-comments/${made.id}`, owner, {
        version: made.version,
        resolved: true,
      }),
    );
    assert.equal(done.resolved, true);
    const late = await api.request('PATCH', `/api/room-comments/${made.id}`, owner, {
      version: made.version,
      resolved: false,
    });
    assert.equal(late.status, 409);
  });

  test('다른 작업의 판 · 없는 댓글은 404, 빈 댓글은 400', async () => {
    const [room] = await roomWithPost();
    const [, otherItem] = await roomWithPost();
    const elsewhere = await api.request('POST', `/api/rooms/${room.id}/comments`, owner, {
      body: '엉뚱한 판',
      itemVersionId: otherItem.versions[0].id,
    });
    assert.equal(elsewhere.status, 404);
    const missing = await api.request('PATCH', `/api/room-comments/${randomUUID()}`, owner, {
      version: 1,
      resolved: true,
    });
    assert.equal(missing.status, 404);
    const empty = await api.request('POST', `/api/rooms/${room.id}/comments`, owner, { body: '' });
    assert.equal(empty.status, 400);
  });
});
