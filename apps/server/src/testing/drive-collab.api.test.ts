import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { ApiClient, type ApiResult, TestUser } from './api-client';

// 문서 같이 쓰기 (파일 D2, 2026-12-11): 웹소켓 /api/collab, 문서 "drive:<파일 id>".
//   모르는 파일 · 문서가 아닌 파일 · 휴지통의 문서는 같은 거절(not_found)
//   모두 나가면 쓰는 중 상태가 남고 다시 열면 그대로 (판은 늘지 않는다)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
const open: { destroy(): void }[] = [];

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const wsUrl = () => `${api.baseUrl.replace(/^http/, 'ws')}/api/collab`;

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

async function newDoc(name: string): Promise<Json> {
  const body = { requestId: randomUUID(), name };
  return ok(await api.request('POST', '/api/drive/docs', owner, body), 201);
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner); // 웹소켓은 사이트 주소의 출처만 받는다
});
after(async () => {
  for (const p of open) p.destroy();
  await api.close();
});

const mark = randomUUID().slice(0, 8);

describe('문서 같이 쓰기 (drive:<파일 id>)', () => {
  test('모르는 파일 · 문서가 아닌 파일 · 휴지통의 문서는 같은 거절', async () => {
    assert.equal((await join(owner, `drive:${randomUUID()}`)).result, 'denied:not_found');
    const query = new URLSearchParams({ name: `글자 ${mark}.txt`, requestId: randomUUID() });
    const uploaded = await fetch(`${api.baseUrl}/api/drive/files?${query}`, {
      method: 'POST',
      headers: { cookie: owner.header, 'content-type': 'application/octet-stream' },
      body: '글자',
    });
    const file = (await uploaded.json()) as Json;
    assert.equal(uploaded.status, 201, JSON.stringify(file));
    assert.equal((await join(owner, `drive:${file.id}`)).result, 'denied:not_found');
    const doc = await newDoc(`버릴 문서 ${mark}`);
    ok(
      await api.request('POST', `/api/drive/files/${doc.id}/trash`, owner, {
        version: doc.version,
      }),
    );
    assert.equal((await join(owner, `drive:${doc.id}`)).result, 'denied:not_found');
  });

  test('로그아웃하면 열어 둔 문서도 닫힌다', async () => {
    const doc = await newDoc(`나갈 문서 ${mark}`);
    const token = await api.connectDevice(owner, `collab 노트북 ${mark}`, 'hub');
    const { ticket } = ok(
      await api.request('POST', '/api/auth/enter-tickets', TestUser.visitor, undefined, {
        authorization: `Bearer ${token}`,
      }),
    );
    const signed = new TestUser((await api.get(`/api/auth/enter?ticket=${ticket}`)).cookies());
    process.env.MOIDA_SOCKET_PING_MS = '100';
    try {
      const { provider, result } = await join(signed, `drive:${doc.id}`);
      assert.equal(result, 'read-write');
      let closed = false;
      provider.on('close', () => {
        closed = true;
      });
      assert.ok((await api.request('POST', '/api/auth/logout', signed)).status < 300);
      await until(() => closed);
    } finally {
      delete process.env.MOIDA_SOCKET_PING_MS;
    }
  });

  test('모두 나가면 쓰는 중 상태가 남고, 다시 열면 그대로다 (판은 늘지 않는다)', async () => {
    const doc = await newDoc(`같이 쓰는 문서 ${mark}`);
    const name = `drive:${doc.id}`;
    const first = await join(owner, name);
    assert.equal(first.result, 'read-write');
    first.doc.getMap('meta').set('baseN', 1);
    first.doc.getText('t').insert(0, '저장될 문서');
    await new Promise((r) => setTimeout(r, 200));
    first.provider.destroy();
    await new Promise((r) => setTimeout(r, 500));

    const again = await join(owner, name);
    await until(() => again.doc.getText('t').toString() === '저장될 문서');
    assert.equal(again.doc.getMap('meta').get('baseN'), 1);
    const read = ok(await api.get(`/api/drive/files/${doc.id}/doc`, owner));
    assert.equal(read.revision, 1, '쓰는 중 상태는 판이 아니다');
    assert.equal(read.body, '');
  });
});
