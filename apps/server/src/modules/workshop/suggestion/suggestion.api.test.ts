import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { MemberSite } from '../../../testing/member-site';
import { Database } from '../../platform';

// AI 제안 (작업장 W3e-1, docs/작업장.md 14.5): AI가 이미 있는 글에 room_put을 부르면 판이 아니라 제안이 생긴다.
// 읽기는 결과물(GET api/room-items/:id)의 suggestions, 닫기는 편집 권한 이상인 사람(관리자 · 회원)만.
// 제안을 내는 AI는 회원의 AI 토큰(W3d)으로 부른다 (에이전트의 길은 testing/workshop-tools.api.test.ts)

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

async function member(roomId: string, role: string): Promise<TestUser> {
  const name = `sg${randomUUID().slice(0, 6)}`;
  const sent = ok(
    await api.request('POST', '/api/grants', owner, {
      requestId: randomUUID(),
      roomId,
      email: MemberSite.emailOf(name),
      role,
    }),
    201,
  );
  const user = await site.reader(name);
  ok(await api.request('POST', '/api/w/invites/accept', user, { token: tokenOf(sent.link) }));
  return user;
}

/** 작업 · 글 하나 · 편집 회원과 그 회원의 AI 토큰 */
async function setup(): Promise<{
  roomId: string;
  itemId: string;
  editor: TestUser;
  token: string;
}> {
  const r = ok(
    await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'design',
      name: `제안 ${randomUUID().slice(0, 6)}`,
    }),
    201,
  );
  const post = ok(
    await api.request('POST', `/api/rooms/${r.id}/posts`, owner, {
      requestId: randomUUID(),
      title: '글',
      body: '첫 문단\n\n둘째 문단',
    }),
    201,
  );
  const editor = await member(r.id, 'edit');
  const made = ok(
    await api.request('POST', `/api/rooms/${r.id}/keys`, editor, {
      requestId: randomUUID(),
      label: 'AI',
    }),
    201,
  );
  return { roomId: r.id, itemId: post.id, editor, token: made.token };
}

async function suggest(token: string, itemId: string, body: string): Promise<[boolean, Json]> {
  const res = await api.mcp(token, 'tools/call', {
    name: 'room_put',
    arguments: { request_id: randomUUID(), item_id: itemId, body, note: '다듬음' },
  });
  assert.equal(res.status, 200, res.text);
  const result = (res.json() as Json).result;
  return [Boolean(result?.isError), result?.structuredContent ?? result ?? {}];
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await MemberSite.open(api, owner);
});
after(async () => {
  await api.close();
});

describe('AI 제안 (W3e-1)', () => {
  test('이미 있는 글에는 판 대신 제안. 판 수는 그대로, 글마다 열린 제안 10개까지', async () => {
    const { roomId, itemId, token } = await setup();
    const [error, put] = await suggest(token, itemId, '첫 문단을 고침\n\n둘째 문단');
    assert.ok(!error, JSON.stringify(put));
    assert.equal(put.item.versions.length, 1);
    assert.equal(put.suggestion.baseN, 1);
    assert.equal(put.suggestion.byKind, 'member');
    assert.equal(put.suggestion.engine, 'own_ai');
    assert.equal(put.suggestion.state, 'open');

    const detail = ok(await api.get(`/api/room-items/${itemId}`, owner));
    assert.equal(detail.versions.length, 1);
    assert.equal(detail.suggestions.length, 1);
    assert.equal(detail.suggestions[0].body, '첫 문단을 고침\n\n둘째 문단');
    const board = ok(await api.get(`/api/rooms/${roomId}/board`, owner));
    assert.equal(board.items[0].suggestions.length, 1);
    assert.equal(board.items[0].suggestions[0].body, null, '목록에는 글을 싣지 않는다');

    for (let i = 0; i < 9; i++) assert.ok(!(await suggest(token, itemId, `안 ${i}`))[0]);
    const [full, why] = await suggest(token, itemId, '열한 번째');
    assert.ok(full);
    assert.match(JSON.stringify(why), /suggestion_full/);
  });

  test('닫기는 편집 권한 이상인 사람만. 다시 닫으면 409, 버전이 다르면 409', async () => {
    const { roomId, itemId, editor, token } = await setup();
    const [, put] = await suggest(token, itemId, '새 글');
    const id = put.suggestion.id;
    const close = (who: TestUser | undefined, version: number, accepted = 1) =>
      api.request('POST', `/api/room-suggestions/${id}/close`, who, {
        version,
        accepted,
        dropped: 1,
      });

    const commenter = await member(roomId, 'comment');
    const denied = await close(commenter, 1);
    assert.equal(denied.status, 403, denied.text);
    assert.equal(denied.json().scope, 'room_role');
    assert.equal((await close(TestUser.visitor, 1)).status, 401);
    const outsider = await member((await setup()).roomId, 'edit');
    assert.equal((await close(outsider, 1)).status, 404);
    assert.equal((await close(editor, 9)).status, 409, '버전이 다름');
    assert.equal((await close(editor, 1, -1)).status, 400);

    const closed = ok(await close(editor, 1));
    assert.equal(closed.state, 'closed');
    assert.equal(closed.accepted, 1);
    assert.equal(closed.dropped, 1);
    assert.equal((await close(owner, closed.version)).status, 409, '이미 닫은 제안');
    assert.equal(ok(await api.get(`/api/room-items/${itemId}`, editor)).suggestions.length, 0);

    // 관리자도 닫는다
    const [, next] = await suggest(token, itemId, '또 새 글');
    const byOwner = ok(
      await api.request('POST', `/api/room-suggestions/${next.suggestion.id}/close`, owner, {
        version: 1,
        accepted: 0,
        dropped: 3,
      }),
    );
    assert.equal(byOwner.state, 'closed');
  });

  test('모두 받기 (K2b): 제안 글이 새 버전, 제안은 닫힘. 낡은 제안 · 같이 쓰는 초안은 409', async () => {
    const { roomId, itemId, editor, token } = await setup();
    const [, first] = await suggest(token, itemId, '첫 문단을 고침\n\n둘째 문단');
    const [, second] = await suggest(token, itemId, '다른 안\n\n둘째 문단');
    const accept = (who: TestUser | undefined, id: string, version = 1) =>
      api.request('POST', `/api/room-suggestions/${id}/accept`, who, { version });

    const commenter = await member(roomId, 'comment');
    assert.equal((await accept(commenter, first.suggestion.id)).status, 403);
    assert.equal((await accept(TestUser.visitor, first.suggestion.id)).status, 401);
    const outsider = await member((await setup()).roomId, 'edit');
    assert.equal((await accept(outsider, first.suggestion.id)).status, 404);
    assert.equal((await accept(editor, first.suggestion.id, 9)).status, 409, '버전이 다름');

    const item = ok(await accept(editor, first.suggestion.id));
    assert.equal(item.versions.length, 2);
    assert.equal(item.versions[0].n, 2);
    assert.equal(item.versions[0].byKind, 'member');
    assert.equal(item.versions[0].note, '제안 받음 · 다듬음');
    assert.deepEqual(
      item.suggestions.map((s: Json) => s.id),
      [second.suggestion.id],
    );
    const latest = ok(await api.get(`/api/room-items/${itemId}`, owner)).versions[0];
    assert.equal(latest.body, '첫 문단을 고침\n\n둘째 문단');
    assert.equal((await accept(owner, first.suggestion.id, 2)).status, 409, '이미 닫은 제안');

    const stale = await accept(owner, second.suggestion.id);
    assert.equal(stale.status, 409, stale.text);
    assert.equal(stale.json().reason, 'suggestion_stale');

    // 같이 쓰기 초안이 마지막 버전보다 새것이면 덮지 않는다
    const [, third] = await suggest(token, itemId, '셋째 안');
    const db = api.service(Database);
    await db.sql`
      INSERT INTO workshop.item_drafts (id, item_id, space_id, state, base_n, updated_by_kind, updated_at)
      SELECT ${randomUUID()}, i.id, i.space_id, '\\x00'::bytea, 2, 'owner', now() + interval '1 minute'
      FROM workshop.items i WHERE i.id = ${itemId}`;
    const ahead = await accept(owner, third.suggestion.id);
    assert.equal(ahead.status, 409, ahead.text);
    assert.equal(ahead.json().reason, 'draft_ahead');
  });

  test('브라우저 작업도 조사 글을 받는다 (K2b)', async () => {
    const make = async (kind: string) =>
      ok(
        await api.request('POST', '/api/rooms', owner, {
          requestId: randomUUID(),
          kind,
          name: `조사 ${randomUUID().slice(0, 6)}`,
        }),
        201,
      );
    const browser = await make('browser');
    const post = ok(
      await api.request('POST', `/api/rooms/${browser.id}/posts`, owner, {
        requestId: randomUUID(),
        title: '경쟁사 조사',
        body: '요약\n\n출처: https://example.com',
      }),
      201,
    );
    assert.equal(post.kind, 'post');
    assert.equal(post.versions[0].n, 1);
  });
});
