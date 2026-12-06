import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { SearchSite } from './search-site';

// 글 같이 쓰기 (docs/작업장.md 13장, W2a): 웹소켓 /api/collab, 문서 "item:<결과물 id>".
//   쿠키 없음 401 · 다른 사이트의 화면 403 · 참여하지 않은 회원 · 글이 아닌 결과물은 같은 거절(not_found)
//   view 회원은 읽기 전용 · 주인과 edit 회원은 함께 고친다 · 모두 나가면 쓰는 중 상태가 남고 다시 열면 그대로 (판은 늘지 않는다)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: SearchSite;
const open: { destroy(): void }[] = [];

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const wsUrl = () => `${api.baseUrl.replace(/^http/, 'ws')}/api/collab`;

/** 업그레이드만 해 본다: 열리면 101, 아니면 그 상태 */
function upgrade(headers: Record<string, string>): Promise<number> {
  return new Promise((done) => {
    const ws = new WebSocket(wsUrl(), { headers });
    ws.on('open', () => {
      ws.close();
      done(101);
    });
    ws.on('unexpected-response', (_req, res) => done(res.statusCode ?? 0));
    ws.on('error', () => done(0));
  });
}

/** 한 사람이 문서 하나에 붙는다. 붙음 · 거절 중 먼저 온 것 */
function join(
  who: TestUser,
  name: string,
): Promise<{ doc: Y.Doc; provider: HocuspocusProvider; result: string }> {
  const doc = new Y.Doc();
  const headers = { cookie: who.header, origin: api.baseUrl };
  /** 쿠키 · Origin을 실어 여는 웹소켓 (브라우저는 저절로 싣는다) */
  class CookieSocket extends WebSocket {
    constructor(url: string) {
      super(url, { headers });
    }
  }
  const socket = new HocuspocusProviderWebsocket({ url: wsUrl(), WebSocketPolyfill: CookieSocket });
  open.push(socket);
  return new Promise((done) => {
    const provider: HocuspocusProvider = new HocuspocusProvider({
      websocketProvider: socket,
      name,
      document: doc,
      token: 'cookie',
      onSynced: (): void => done({ doc, provider, result: provider.authorizedScope ?? 'synced' }),
      onAuthenticationFailed: ({ reason }): void =>
        done({ doc, provider, result: `denied:${reason}` }),
    });
    open.push(provider);
    provider.attach(); // 바깥에서 만든 소켓은 스스로 붙지 않는다
  });
}

/** 조건이 맞을 때까지 기다린다 (같이 쓰기는 비동기로 퍼진다) */
async function until(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('기다린 일이 오지 않았어요');
    await new Promise((r) => setTimeout(r, 30));
  }
}

const tokenOf = (link: string): string => String(new URL(link, 'http://x').searchParams.get('t'));

async function room(kind = 'design'): Promise<string> {
  const body = { requestId: randomUUID(), kind, name: `같이 쓰기 ${kind}` };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201).id;
}

async function post(roomId: string): Promise<Json> {
  const body = { requestId: randomUUID(), title: '같이 쓰는 글', body: '# 처음' };
  return ok(await api.request('POST', `/api/rooms/${roomId}/posts`, owner, body), 201);
}

async function member(roomId: string, role: string): Promise<TestUser> {
  const name = `c${role}${randomUUID().slice(0, 6)}`;
  const sent = ok(
    await api.request('POST', '/api/grants', owner, {
      requestId: randomUUID(),
      roomId,
      email: SearchSite.emailOf(name),
      role,
    }),
    201,
  );
  const user = await site.reader(name);
  ok(await api.request('POST', '/api/w/invites/accept', user, { token: tokenOf(sent.link) }));
  return user;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await SearchSite.open(api, owner);
});
after(async () => {
  for (const p of open) p.destroy();
  await api.close();
});

describe('같이 쓰기 길 (/api/collab)', () => {
  test('쿠키가 없으면 401, 다른 사이트의 화면이면 403', async () => {
    assert.equal(await upgrade({ origin: api.baseUrl }), 401);
    assert.equal(await upgrade({ cookie: owner.header, origin: 'https://evil.example' }), 403);
    assert.equal(await upgrade({ cookie: owner.header }), 403, 'Origin이 없는 연결도 막는다');
    assert.equal(await upgrade({ cookie: owner.header, origin: api.baseUrl }), 101);
  });

  test('참여하지 않은 회원 · 글이 아닌 결과물 · 모르는 문서는 같은 거절', async () => {
    const roomId = await room();
    const item = await post(roomId);
    const stranger = await site.reader(`cx${randomUUID().slice(0, 6)}`);
    assert.equal((await join(stranger, `item:${item.id}`)).result, 'denied:not_found');
    assert.equal((await join(owner, `item:${randomUUID()}`)).result, 'denied:not_found');
    assert.equal((await join(owner, 'room:x')).result, 'denied:not_found');
    assert.equal((await join(owner, 'item:not-uuid')).result, 'denied:invalid_request');
  });

  test('주인과 edit 회원이 함께 고치고, view 회원은 읽기만', async () => {
    const roomId = await room();
    const item = await post(roomId);
    const name = `item:${item.id}`;
    const editor = await member(roomId, 'edit');
    const viewer = await member(roomId, 'view');

    const a = await join(owner, name);
    const b = await join(editor, name);
    const c = await join(viewer, name);
    assert.equal(a.result, 'read-write');
    assert.equal(b.result, 'read-write');
    assert.equal(c.result, 'readonly');

    a.doc.getText('t').insert(0, '주인 ');
    await until(() => b.doc.getText('t').toString().includes('주인'));
    b.doc.getText('t').insert(b.doc.getText('t').length, '회원');
    await until(() => c.doc.getText('t').toString() === '주인 회원');
    c.doc.getText('t').insert(0, '몰래 ');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(a.doc.getText('t').toString(), '주인 회원', '읽기 전용의 고침은 퍼지지 않는다');
  });

  test('모두 나가면 쓰는 중 상태가 남고, 다시 열면 그대로다 (판은 늘지 않는다)', async () => {
    const roomId = await room();
    const item = await post(roomId);
    const name = `item:${item.id}`;
    const first = await join(owner, name);
    first.doc.getMap('meta').set('baseN', 1);
    first.doc.getText('t').insert(0, '저장될 글');
    await new Promise((r) => setTimeout(r, 200));
    first.provider.destroy();
    await new Promise((r) => setTimeout(r, 500));

    const again = await join(owner, name);
    await until(() => again.doc.getText('t').toString() === '저장될 글');
    assert.equal(again.doc.getMap('meta').get('baseN'), 1);
    const detail = ok(await api.get(`/api/room-items/${item.id}`, owner));
    assert.equal(detail.versions.length, 1, '쓰는 중 상태는 판이 아니다');
  });

  test('보관한 작업은 주인도 읽기 전용, 파일 결과물은 거절', async () => {
    const roomId = await room('design');
    const query = new URLSearchParams({ name: 'a.txt' });
    const uploaded = await fetch(`${api.baseUrl}/api/rooms/${roomId}/files?${query}`, {
      method: 'POST',
      headers: {
        cookie: owner.header,
        origin: api.baseUrl,
        'content-type': 'application/octet-stream',
      },
      body: '글자',
    });
    const file = (await uploaded.json()) as Json;
    assert.equal(uploaded.status, 201, JSON.stringify(file));
    assert.equal((await join(owner, `item:${file.id}`)).result, 'denied:not_found');

    const blog = await room();
    const item = await post(blog);
    const detail = ok(await api.get(`/api/rooms/${blog}`, owner));
    ok(
      await api.request('PATCH', `/api/rooms/${blog}`, owner, {
        version: detail.room.version,
        archived: true,
      }),
    );
    assert.equal((await join(owner, `item:${item.id}`)).result, 'readonly');
  });
});
