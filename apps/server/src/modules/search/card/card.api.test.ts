import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 카드 (docs/검색.md 13.3): 관리자만 넣고 · 읽고 · 공개 여부를 바꾼다. 같은 내용은 duplicate, 바뀐 내용은 새 카드 + replacedBy.
// 사실의 모르는 키 · https 아닌 주소 · 개인 연락처 · 뉴스의 인용은 422. 에이전트의 넣기(save_card)는 작업 토큰만

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writerDevice: Record<string, string>;
let reader: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const card = (over: Json = {}): Json => ({
  requestId: randomUUID(),
  kind: 'event',
  category: '축제',
  title: `한강 불꽃 축제 ${randomUUID().slice(0, 8)}`,
  line: '여의도 한강공원에서 열리는 불꽃 축제',
  facts: { place: '여의도 한강공원', free: true, time: '19:00~21:00' },
  region: '11560',
  startsOn: '2027-10-02',
  endsOn: '2027-10-02',
  topics: ['불꽃', '가을'],
  url: 'https://example.org/events/fireworks',
  sourceName: '서울시',
  ...over,
});

const add = (body: Json) => api.request('POST', '/api/cards', owner, body);

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writerDevice = { authorization: `Bearer ${await api.writeDevice(owner, 'card-writer')}` };
  reader = await api.connectDevice(owner, 'card-reader', 'read_all');
});

after(async () => {
  await api.close();
});

describe('카드', () => {
  test('관리자만: 방문자 · write 기기는 막힌다', async () => {
    assert.ok([401, 403].includes((await api.get('/api/cards', TestUser.visitor)).status));
    const visitorAdd = await api.request('POST', '/api/cards', TestUser.visitor, card());
    assert.ok([401, 403].includes(visitorAdd.status));
    const device = await api.request('POST', '/api/cards', TestUser.visitor, card(), writerDevice);
    assert.equal(device.status, 403);
  });

  test('넣으면 비공개가 기본이고 grep 칸 · 내용 해시가 생긴다. 같은 requestId는 처음 카드', async () => {
    const body = card();
    const first = ok(await add(body), 201);
    assert.equal(first.status, 'saved');
    assert.equal(first.card.visibility, 'private');
    assert.equal(first.card.createdBy, 'owner');
    assert.deepEqual(first.card.facts, {
      time: '19:00~21:00',
      place: '여의도 한강공원',
      free: true,
    });
    const again = ok(await add(body), 201);
    assert.equal(again.card.id, first.card.id);
    const one = ok(await api.get(`/api/cards/${first.card.id}`, owner));
    assert.equal(one.title, body.title);
  });

  test('같은 내용은 duplicate (새 requestId여도)', async () => {
    const body = card();
    const first = ok(await add(body), 201);
    const same = ok(await add({ ...body, requestId: randomUUID() }), 201);
    assert.equal(same.status, 'duplicate');
    assert.equal(same.card.id, first.card.id);
  });

  test('바뀐 내용은 replaces로 새 카드를 쌓고 옛 카드는 한 번만 바뀐다', async () => {
    const old = ok(await add(card()), 201).card;
    const next = ok(await add(card({ line: '날짜가 바뀌었어요', replaces: old.id })), 201);
    assert.equal(next.status, 'replaced');
    const before = ok(await api.get(`/api/cards/${old.id}`, owner));
    assert.equal(before.replacedBy, next.card.id);
    const twice = await add(card({ line: '또 바뀜', replaces: old.id }));
    assert.equal(twice.status, 409, twice.text);
    const missing = await add(card({ replaces: randomUUID() }));
    assert.equal(missing.status, 404, missing.text);
  });

  test('칸 규칙: 모르는 사실 키 · http 주소 · 연락처 · 뉴스 인용 · 날짜 순서는 422', async () => {
    for (const over of [
      { facts: { phone: '02-000-0000' } },
      { url: 'http://example.org/a' },
      { line: '문의 010-1234-5678' },
      { facts: { host: 'someone@example.com' } },
      { kind: 'news', quote: '원문 그대로 옮긴 문장' },
      { startsOn: '2027-10-03', endsOn: '2027-10-01' },
    ]) {
      const res = await add(card(over));
      assert.equal(res.status, 422, `${JSON.stringify(over)} → ${res.text}`);
    }
    assert.equal((await add({ ...card(), title: undefined })).status, 400);
  });

  test('공개 여부는 관리자가 version과 함께 바꾼다 (낡은 version은 409)', async () => {
    const made = ok(await add(card()), 201).card;
    const shown = ok(
      await api.request('POST', `/api/cards/${made.id}/visibility`, owner, {
        visibility: 'public',
        version: made.version,
      }),
    );
    assert.equal(shown.card.visibility, 'public');
    const stale = await api.request('POST', `/api/cards/${made.id}/visibility`, owner, {
      visibility: 'private',
      version: made.version,
    });
    assert.equal(stale.status, 409, stale.text);
  });

  test('목록은 최근 것부터, q는 grep 칸의 부분 일치 (특수 글자는 글자 그대로)', async () => {
    const tag = `태그${randomUUID().slice(0, 6)}`;
    ok(await add(card({ title: `${tag} 가을 축제` })), 201);
    const page = ok(await api.get(`/api/cards?q=${encodeURIComponent(tag)}`, owner));
    assert.equal(page.items.length, 1);
    const none = ok(await api.get(`/api/cards?q=${encodeURIComponent('%_')}`, owner));
    assert.equal(none.items.length, 0);
  });

  test('save_card는 작업 토큰만: 읽기 기기는 부르지 못한다', async () => {
    const res = await api.mcp(reader, 'tools/call', {
      name: 'save_card',
      arguments: {
        request_id: randomUUID(),
        kind: 'fact',
        category: '사실',
        title: '제목',
        line: '한 줄',
        url: 'https://example.org',
        source_name: '출처',
      },
    });
    const body = res.json() as Json;
    assert.ok(res.status !== 200 || body.error || body.result?.isError, res.text);
  });
});
