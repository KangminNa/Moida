import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { MemberSite } from '../../../testing/member-site';

// 참여자의 AI 토큰 (작업장 W3d, docs/작업장.md 14.4): 편집 권한 이상인 회원이 만들고(관리자 · 댓글 권한 403, 참여하지 않으면 404,
// 방문자 401), 토큰은 /mcp에서 그 작업 하나와 작업장 도구 셋만 연다. 쓸 때마다 참여 권한을 다시 보고, 끊으면 바로 닫힌다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: MemberSite;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const tokenOf = (link: string): string => String(new URL(link, 'http://x').searchParams.get('t'));

async function room(): Promise<Json> {
  const body = { requestId: randomUUID(), kind: 'design', name: `AI ${randomUUID().slice(0, 6)}` };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}

async function member(roomId: string, role: string): Promise<[TestUser, string]> {
  const name = `key${randomUUID().slice(0, 6)}`;
  const email = MemberSite.emailOf(name);
  const sent = ok(
    await api.request('POST', '/api/grants', owner, {
      requestId: randomUUID(),
      roomId,
      email,
      role,
    }),
    201,
  );
  const user = await site.reader(name);
  ok(await api.request('POST', '/api/w/invites/accept', user, { token: tokenOf(sent.link) }));
  return [user, email];
}

const makeKey = (roomId: string, who: TestUser | undefined, requestId = randomUUID()) =>
  api.request('POST', `/api/rooms/${roomId}/keys`, who, { requestId, label: '내 Claude Code' });

/** 도구 부르기: [HTTP 상태, 도구 오류인지, 결과] */
async function tool(
  token: string,
  name: string,
  args: Json = {},
): Promise<[number, boolean, Json]> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  if (res.status !== 200) return [res.status, true, {}];
  const result = res.json().result as { isError?: boolean; structuredContent?: Json };
  return [200, Boolean(result?.isError), result?.structuredContent ?? res.json()];
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await MemberSite.open(api, owner);
});
after(async () => {
  await api.close();
});

describe('참여자의 AI 토큰 (W3d)', () => {
  test('편집 권한의 회원만 만들고, 원문은 한 번 · 작업마다 3개까지', async () => {
    const r = await room();
    const [editor] = await member(r.id, 'edit');
    const [commenter] = await member(r.id, 'comment');
    const requestId = randomUUID();
    const made = ok(await makeKey(r.id, editor, requestId), 201);
    assert.match(made.token, /^moida_room_[A-Za-z0-9_-]{40,}$/);
    assert.equal(made.key.label, '내 Claude Code');
    assert.equal(made.key.revokedAt, null);
    assert.ok(!JSON.stringify(made.key).includes('hash'));
    const again = ok(await makeKey(r.id, editor, requestId), 201);
    assert.equal(again.token, null);
    assert.equal(again.key.id, made.key.id);

    assert.equal((await makeKey(r.id, commenter)).status, 403);
    assert.equal((await makeKey(r.id, commenter)).json().scope, 'room_role');
    assert.equal((await makeKey(r.id, owner)).status, 403);
    assert.equal((await makeKey(r.id, TestUser.visitor)).status, 401);
    assert.equal((await makeKey((await room()).id, editor)).status, 404);

    ok(await makeKey(r.id, editor), 201);
    ok(await makeKey(r.id, editor), 201);
    const full = await makeKey(r.id, editor);
    assert.equal(full.status, 422, full.text);
    assert.equal(full.json().reason, 'room_key_max');

    const mine = ok(await api.get(`/api/rooms/${r.id}/keys`, editor));
    assert.equal(mine.items.length, 3);
    assert.equal(ok(await api.get(`/api/rooms/${r.id}/keys`, commenter)).items.length, 0);
    assert.equal(ok(await api.get(`/api/rooms/${r.id}/keys`, owner)).items.length, 3);
  });

  test('토큰은 /mcp에서 그 작업과 작업장 도구(디자인 포함)만. 판은 회원의 AI로 남는다', async () => {
    const r = await room();
    const [editor] = await member(r.id, 'edit');
    const { token } = ok(await makeKey(r.id, editor), 201);

    const list = await api.mcp(token, 'tools/list');
    assert.equal(list.status, 200, list.text);
    const names = ((list.json() as Json).result.tools as Json[]).map((t) => t.name).sort();
    assert.deepEqual(names, [
      'room',
      'room_card',
      'room_comment',
      'room_design',
      'room_design_api',
      'room_design_code',
      'room_design_comment',
      'room_design_keep',
      'room_design_new',
      'room_design_shot',
      'room_put',
      'room_template',
    ]);
    // REST에서는 방문자와 같다
    assert.equal(
      (
        await api.request('GET', `/api/rooms/${r.id}/keys`, undefined, undefined, {
          authorization: `Bearer ${token}`,
        })
      ).status,
      401,
    );

    const [, seenError, seen] = await tool(token, 'room');
    assert.ok(!seenError, JSON.stringify(seen));
    assert.equal(seen.room.id, r.id);
    const [, putError, put] = await tool(token, 'room_put', {
      request_id: randomUUID(),
      title: 'AI 초안',
      body: '# 첫 판',
    });
    assert.ok(!putError, JSON.stringify(put));
    assert.equal(put.item.versions[0].byKind, 'member');
    assert.equal(put.item.versions[0].engine, 'own_ai');
    const [, commentError] = await tool(token, 'room_comment', { body: '이 부분 다듬었어요' });
    assert.ok(!commentError);

    const [, briefError] = await tool(token, 'room_brief', { request_id: randomUUID() });
    assert.ok(briefError);
    const [, outputError] = await tool(token, 'room_put', {
      request_id: randomUUID(),
      output_id: randomUUID(),
    });
    assert.ok(outputError);
    const other = await room();
    const [, otherError] = await tool(token, 'room', { item_id: other.id });
    assert.ok(otherError);
  });

  test('권한을 내리면 쓰지 못하고, 끊으면 닫힌다 (관리자도 끊는다)', async () => {
    const r = await room();
    const [editor, email] = await member(r.id, 'edit');
    const first = ok(await makeKey(r.id, editor), 201);
    const second = ok(await makeKey(r.id, editor), 201);

    const { grants } = ok(await api.get(`/api/rooms/${r.id}`, owner));
    const grant = (grants as Json[]).find((g) => g.email === email) as Json;
    ok(
      await api.request('PATCH', `/api/grants/${grant.id}`, owner, {
        version: grant.version,
        role: 'comment',
      }),
    );
    const [, putError] = await tool(first.token, 'room_put', {
      request_id: randomUUID(),
      title: 't',
      body: 'b',
    });
    assert.ok(putError);
    const [, commentError] = await tool(first.token, 'room_comment', { body: '댓글은 돼요' });
    assert.ok(!commentError);

    const own = await api.request('POST', `/api/room-keys/${first.key.id}/revoke`, editor);
    assert.equal(ok(own).revokedAt !== null, true);
    assert.equal(
      (await api.request('POST', `/api/room-keys/${first.key.id}/revoke`, editor)).status,
      409,
    );
    assert.equal((await api.mcp(first.token, 'tools/list')).status, 401);

    const [stranger] = await member(r.id, 'edit');
    assert.equal(
      (await api.request('POST', `/api/room-keys/${second.key.id}/revoke`, stranger)).status,
      404,
    );
    ok(await api.request('POST', `/api/room-keys/${second.key.id}/revoke`, owner));
    assert.equal((await api.mcp(second.token, 'tools/list')).status, 401);
    assert.equal(ok(await api.get(`/api/rooms/${r.id}/keys`, editor)).items.length, 0);
  });
});
