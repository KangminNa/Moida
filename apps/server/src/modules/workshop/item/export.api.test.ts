import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { SearchSite } from '../../../testing/search-site';
import { ZipReader } from '../../platform';
import { CardRenderGateway } from './card-render.gateway';

// 결과물 내보내기 (작업장 W4d, docs/작업장.md 15.4): 버전 하나(글 md · 카드뉴스 zip)는 보기 권한 이상,
// 작업 전체 zip은 관리자 · 편집 권한 이상. 방문자 401 · 참여하지 않은 회원 404 · 파일 버전은 422 export_kind.
// 카드뉴스는 진짜 서버 브라우저 없이 CardRenderGateway.render를 바꿔 낀다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: SearchSite;
const PNG = (n: number) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(`장 ${n}`),
  ]);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

/** 내려받기: 상태 · 머리 · 바이트 */
async function download(path: string, who: TestUser) {
  const res = await fetch(`${api.baseUrl}${path}`, { headers: { cookie: who.header } });
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
}

async function member(roomId: string, role: string): Promise<TestUser> {
  const name = `${role}${randomUUID().slice(0, 6)}`;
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
  const token = String(new URL(sent.link, 'http://x').searchParams.get('t'));
  ok(await api.request('POST', '/api/w/invites/accept', user, { token }));
  return user;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await SearchSite.open(api, owner);
  const render = api.service(CardRenderGateway);
  render.reachable = async () => true;
  render.render = async (_frame, slots) => slots.map((_, i) => PNG(i + 1));
});
after(async () => {
  await api.close();
});

describe('결과물 내보내기 (W4d)', () => {
  test('글 버전은 md, 카드뉴스는 PNG zip, 파일은 422, 권한마다 다르다', async () => {
    const r = ok(
      await api.request('POST', '/api/rooms', owner, {
        requestId: randomUUID(),
        kind: 'design',
        name: '봄/호 "특집"',
      }),
      201,
    );
    ok(
      await api.request('POST', `/api/rooms/${r.id}/brief`, owner, {
        requestId: randomUUID(),
        section: 'decision',
        body: '사진은 세로로',
      }),
      201,
    );
    const post = ok(
      await api.request('POST', `/api/rooms/${r.id}/posts`, owner, {
        requestId: randomUUID(),
        title: '첫 글: 봄',
        body: '# 안녕\n\n본문',
      }),
      201,
    );
    const template = ok(
      await api.request('POST', '/api/templates', owner, {
        requestId: randomUUID(),
        kind: 'card',
        name: `카드 ${randomUUID().slice(0, 4)}`,
        html: '<h1 data-slot="title">제목</h1>',
        width: 1080,
        height: 1350,
      }),
      201,
    );
    const card = ok(
      await api.request('POST', `/api/rooms/${r.id}/cards`, owner, {
        requestId: randomUUID(),
        title: '카드',
        templateId: template.id,
        cards: [{ slots: { title: '하나' } }, { slots: { title: '둘' } }],
      }),
      201,
    );
    const file = await fetch(`${api.baseUrl}/api/rooms/${r.id}/files?name=memo.txt`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', cookie: owner.header },
      body: Buffer.from('메모'),
    });
    const fileItem = (await file.json()) as Json;
    assert.equal(file.status, 201, JSON.stringify(fileItem));

    const postPath = `/api/room-versions/${post.versions[0].id}/export`;
    assert.equal((await download(postPath, TestUser.visitor)).status, 401);
    const stranger = await site.reader(`s${randomUUID().slice(0, 6)}`);
    assert.equal((await download(postPath, stranger)).status, 404);
    const viewer = await member(r.id, 'view');
    const editor = await member(r.id, 'edit');

    const md = await download(postPath, viewer);
    assert.equal(md.status, 200);
    assert.match(String(md.headers.get('content-type')), /^text\/markdown/);
    assert.equal(md.headers.get('x-content-type-options'), 'nosniff');
    assert.match(String(md.headers.get('content-disposition')), /^attachment;.*filename\*=UTF-8''/);
    const text = md.body.toString('utf8');
    assert.match(text, /^---\nmoida_format: 1\nmoida_type: room_post\n/);
    assert.match(text, /title: "첫 글: 봄"/);
    assert.match(text, /---\n\n# 안녕\n\n본문\n$/);

    const cardZip = await download(`/api/room-versions/${card.versions[0].id}/export`, viewer);
    assert.equal(cardZip.status, 200);
    assert.equal(Number(cardZip.headers.get('content-length')), cardZip.body.length);
    const pages = ZipReader.read(cardZip.body);
    assert.deepEqual([...pages.keys()], ['01.png', '02.png', 'slots.json']);
    assert.match(String(pages.get('02.png')), /장 2/);
    assert.deepEqual(JSON.parse(String(pages.get('slots.json'))).cards[0], {
      slots: { title: '하나' },
    });

    const kind = await api.get(`/api/room-versions/${fileItem.versions[0].id}/export`, owner);
    assert.equal(kind.status, 422, kind.text);
    assert.equal(kind.json().reason, 'export_kind');

    const roomPath = `/api/rooms/${r.id}/export`;
    assert.equal((await download(roomPath, TestUser.visitor)).status, 401);
    assert.equal((await download(roomPath, stranger)).status, 404);
    assert.equal((await download(roomPath, viewer)).status, 403);
    const whole = await download(roomPath, editor);
    assert.equal(whole.status, 200);
    assert.equal(Number(whole.headers.get('content-length')), whole.body.length);
    const files = ZipReader.read(whole.body);
    const id8 = (id: string) => id.slice(0, 8);
    assert.deepEqual([...files.keys()].sort(), [
      `cards/카드-${id8(card.id)}/01.png`,
      `cards/카드-${id8(card.id)}/02.png`,
      `cards/카드-${id8(card.id)}/slots.json`,
      `files/${id8(fileItem.id)}-memo.txt`,
      `posts/첫 글 봄-${id8(post.id)}.md`,
      'room.md',
    ]);
    assert.equal(String(files.get(`files/${id8(fileItem.id)}-memo.txt`)), '메모');
    const room = String(files.get('room.md'));
    assert.match(room, /moida_type: room\n/);
    assert.match(room, /## 결정\n\n- 사진은 세로로/);
    assert.match(
      String(whole.headers.get('content-disposition')),
      /filename\*=UTF-8''%EB%B4%84%20%ED%98%B8%20%ED%8A%B9%EC%A7%91\.zip/,
    );
    assert.equal((await download(roomPath, owner)).status, 200);
  });
});
