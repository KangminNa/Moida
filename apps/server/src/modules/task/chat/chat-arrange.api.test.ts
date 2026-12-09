import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 대화 관리 (Moida 2 S6): 이름 바꾸기 · 고정(목록 맨 위) · 찾기(제목 · 관리자가 보낸 메시지). 관리자만

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
const mark = randomUUID().slice(0, 8);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const open = async (message: string): Promise<Json> =>
  ok(await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message }), 201);
const arrange = (chat: Json, body: Json, as: TestUser = owner) =>
  api.request('PATCH', `/api/chats/${chat.id}/arrange`, as, body);
const list = async (query = ''): Promise<Json[]> =>
  ok(await api.get(`/api/chats${query}`, owner)).chats as Json[];

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
});
after(() => api.close());

describe('대화 관리', () => {
  test('이름 바꾸기: 관리자만, 판을 보고, 빈 이름 · 칸 없는 요청은 막는다', async () => {
    const chat = await open(`이름 바꿀 대화 ${mark}`);
    assert.equal(
      (await arrange(chat, { version: chat.version, title: '새 이름' }, TestUser.visitor)).status,
      403,
    );
    assert.equal((await arrange(chat, { version: chat.version })).status, 400);
    assert.equal((await arrange(chat, { version: chat.version, title: '   ' })).status, 422);
    const renamed = ok(
      await arrange(chat, { version: chat.version, title: `  새 이름 ${mark}  ` }),
    );
    assert.equal(renamed.title, `새 이름 ${mark}`);
    assert.equal(renamed.version, chat.version + 1);
    assert.equal((await arrange(chat, { version: chat.version, title: '늦은 이름' })).status, 409);
    const detail = ok(await api.get(`/api/chats/${chat.id}`, owner));
    assert.equal(detail.chat.title, `새 이름 ${mark}`);
    // 프로젝트로 연 대화(2026-12-09)는 대화 이름을 바꾸면 그 프로젝트 이름도
    assert.equal(detail.chat.projectId, null);
    const body = { version: detail.chat.version };
    const linked = ok(await api.request('POST', `/api/chats/${chat.id}/project`, owner, body));
    const again = ok(await arrange(linked, { version: linked.version, title: `다시 ${mark}` }));
    const project = ok(await api.get(`/api/projects/${again.projectId}`, owner));
    assert.equal(project.name, `다시 ${mark}`);
  });

  test('고정한 대화는 더 늦게 고친 대화보다 위에, 풀면 제자리로', async () => {
    const older = await open(`고정할 대화 ${mark}`);
    const newer = await open(`나중 대화 ${mark}`);
    const pinned = ok(await arrange(older, { version: older.version, pinned: true }));
    assert.equal(typeof pinned.pinnedAt, 'string');
    const ids = (await list()).map((c) => c.id);
    assert.ok(ids.indexOf(older.id) < ids.indexOf(newer.id), '고정한 대화가 먼저');
    const again = ok(await arrange(older, { version: pinned.version, pinned: true }));
    assert.equal(again.pinnedAt, pinned.pinnedAt, '다시 고정해도 고정한 때는 그대로');
    const loose = ok(await arrange(older, { version: again.version, pinned: false }));
    assert.equal(loose.pinnedAt, null);
    const after = (await list()).map((c) => c.id);
    assert.ok(after.indexOf(newer.id) < after.indexOf(older.id), '풀면 고친 순서대로');
  });

  test('찾기: 제목이나 내가 보낸 메시지에 든 글자 (대소문자 무시, 특수 글자는 그대로)', async () => {
    const titled = await open(`Moida 찾기 제목 ${mark}`);
    const inside = await open(`첫 줄만 제목\n둘째 줄에 숨은말-${mark} 50%_`);
    const found = (q: string) =>
      list(`?q=${encodeURIComponent(q)}`).then((chats) => chats.map((c) => c.id));
    assert.deepEqual(await found(`MOIDA 찾기 제목 ${mark}`), [titled.id]);
    assert.deepEqual(await found(`숨은말-${mark}`), [inside.id]);
    assert.deepEqual(await found(`${mark} 50%_`), [inside.id], '% · _는 무늬가 아니다');
    assert.deepEqual(await found(`없는 글자 ${randomUUID()}`), []);
    assert.equal((await api.get(`/api/chats?q=${'가'.repeat(101)}`, owner)).status, 400);
  });
});
