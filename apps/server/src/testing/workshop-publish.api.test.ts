import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { SearchLetterJob } from '../modules/search';
import { CardRenderGateway } from '../modules/workshop';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { SearchSite } from './search-site';

// 발행 계획 (작업장 W4c, docs/작업장.md 15.3): 결과물 버전(글 · 카드뉴스)을 구독 메일 흐름 하나에 보낼 계획.
//   방문자 401 · 보기 권한 403 · 편집 권한 이상이 올린다(보낼 곳은 관리자만 403) · 같은 버전에 기다리는 것은 하나(409)
//   보낼 곳(구독 흐름의 이름)은 관리자만 본다 · 관리자만 정한다(곳이 없으면 422 no_place, 한 번만 409, 같은 곳에 두 번 409)
//   승인하면 그 흐름을 구독한 사람에게만 한 통 (구독 메일의 반복 작업이 보낸다), 카드뉴스의 장은 서명한 링크로
//   (권한 · 에이전트는 workshop/publish/publish.api.test.ts)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: SearchSite;
let letters: SearchLetterJob;
const tag = `발행${randomUUID().slice(0, 6)}`;
const readerName = `pub${randomUUID().slice(0, 6)}`;
const outsiderName = `out${randomUUID().slice(0, 6)}`;
const savedWeb = process.env.MOIDA_WEB_URL;
/** 시험 구독의 흐름 열쇠 (places에서 찾는다) */
let place = '';

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function room(): Promise<Json> {
  const body = {
    requestId: randomUUID(),
    kind: 'design',
    name: `발행 ${randomUUID().slice(0, 6)}`,
  };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}

/** 작업의 글 하나 → 그 버전 id */
async function post(roomId: string, body: string): Promise<{ itemId: string; versionId: string }> {
  const item = ok(
    await api.request('POST', `/api/rooms/${roomId}/posts`, owner, {
      requestId: randomUUID(),
      title: '보낼 글',
      body,
    }),
    201,
  );
  return { itemId: item.id, versionId: item.versions[0].id };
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

const plan = (roomId: string, who: TestUser, body: Json) =>
  api.request('POST', `/api/rooms/${roomId}/publishes`, who, { requestId: randomUUID(), ...body });

const decide = (id: string, how: 'approve' | 'reject', body: Json, who = owner) =>
  api.request('POST', `/api/publishes/${id}/${how}`, who, body);

before(async () => {
  // 메일 본문의 링크는 웹 주소로 만든다 (없으면 422 mail_closed)
  process.env.MOIDA_WEB_URL = 'http://localhost:3999';
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await SearchSite.open(api, owner);
  letters = api.service(SearchLetterJob);
  // 구독한 사람 하나 (그 흐름에 보낸다)와 다른 흐름을 구독한 사람 하나 (받지 않는다)
  const reader = await site.reader(readerName);
  const outsider = await site.reader(outsiderName);
  const q = `${tag} 소식`;
  ok(
    await api.request('POST', '/api/subscriptions', reader, {
      q,
      cadence: 'weekly',
      format: 'list',
    }),
    201,
  );
  ok(
    await api.request('POST', '/api/subscriptions', outsider, {
      q: `${tag} 다른 이야기`,
      cadence: 'weekly',
      format: 'list',
    }),
    201,
  );
  const { places } = ok(await api.get('/api/publish-places', owner));
  const found = (places as Json[]).find((p) => String(p.label).includes(q));
  assert.ok(found, '시험 구독의 흐름이 보낼 곳에 있어야 해요');
  assert.equal(found.readers, 1);
  place = found.ref;
});

after(async () => {
  process.env.MOIDA_WEB_URL = savedWeb;
  await api.close();
});

describe('발행 계획 (W4c)', () => {
  test('승인: 관리자만 · 곳이 없으면 422 · 그 흐름의 구독자에게만 한 통 · 한 번만', async () => {
    const r = await room();
    const editor = await member(r.id, 'edit');
    const { versionId } = await post(r.id, `${tag} 본문 한 줄`);
    const made = ok(
      await plan(r.id, editor, { itemVersionId: versionId, subject: `${tag} 제목`, intro: '안녕' }),
      201,
    );
    assert.equal((await decide(made.id, 'approve', { version: made.version }, editor)).status, 403);
    const none = await decide(made.id, 'approve', { version: made.version });
    assert.equal(none.status, 422, none.text);
    assert.equal(none.json().reason, 'no_place');
    const wrong = await decide(made.id, 'approve', {
      version: made.version,
      place: 'weekly|list|x',
    });
    assert.equal(wrong.json().reason, 'no_place');

    const done = ok(await decide(made.id, 'approve', { version: made.version, place }));
    assert.equal(done.state, 'approved');
    assert.equal(done.readers, 1);
    assert.match(done.placeLabel, new RegExp(tag));
    const again = await decide(made.id, 'reject', { version: done.version });
    assert.equal(again.status, 409, again.text);

    const same = ok(await plan(r.id, owner, { itemVersionId: versionId, subject: '다시' }), 201);
    const dup = await decide(same.id, 'approve', { version: same.version, place });
    assert.equal(dup.status, 409, dup.text);
    assert.equal(dup.json().reason, 'already_sent');
    ok(await decide(same.id, 'reject', { version: same.version, note: '이미 보냄' }));

    await letters.run();
    const box = site.mailbox.to(SearchSite.emailOf(readerName));
    const mail = box.find((m) => m.subject === `${tag} 제목`);
    assert.ok(mail, '구독한 사람에게 한 통');
    assert.match(mail.text, /^안녕\n\n/);
    assert.match(mail.text, new RegExp(`${tag} 본문 한 줄`));
    assert.match(mail.text, /해지: /);
    assert.equal(
      site.mailbox.to(SearchSite.emailOf(outsiderName)).some((m) => m.subject === `${tag} 제목`),
      false,
      '다른 흐름의 구독자는 받지 않는다',
    );
    const listed = ok(await api.get(`/api/rooms/${r.id}/publishes`, editor));
    const sent = listed.items.find((p: Json) => p.id === made.id);
    assert.deepEqual(
      { status: sent.progress.status, sent: sent.progress.sent },
      { status: 'sent', sent: 1 },
    );
    const issues = ok(await api.get('/api/search/letters', owner));
    assert.ok(
      issues.items.some((i: Json) => i.origin === 'workshop' && i.subject === `${tag} 제목`),
    );
  });

  test('카드뉴스: 장마다 서명한 링크, 틀린 링크는 404 · 파일은 보내지 않는다', async () => {
    const render = api.service(CardRenderGateway);
    const png = (n: number) =>
      Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from(`발행 장 ${n} ${randomUUID()}`),
      ]);
    render.render = async (_frame, slots) => slots.map((_, i) => png(i + 1));
    const r = await room();
    const t = ok(
      await api.request('POST', '/api/templates', owner, {
        requestId: randomUUID(),
        kind: 'card',
        name: `카드 ${randomUUID().slice(0, 4)}`,
        html: '<h1 data-slot="title">제목</h1>',
        css: '',
        width: 1080,
        height: 1350,
      }),
      201,
    );
    const card = ok(
      await api.request('POST', `/api/rooms/${r.id}/cards`, owner, {
        requestId: randomUUID(),
        title: '카드',
        templateId: t.id,
        cards: [{ slots: { title: '하나' } }, { slots: { title: '둘' } }],
      }),
      201,
    );
    const made = ok(
      await plan(r.id, owner, {
        itemVersionId: card.versions[0].id,
        subject: `${tag} 카드`,
        place,
      }),
      201,
    );
    assert.match(made.placeLabel, new RegExp(tag));
    ok(await decide(made.id, 'approve', { version: made.version }));
    await letters.run();
    const mail = site.mailbox
      .to(SearchSite.emailOf(readerName))
      .find((m) => m.subject === `${tag} 카드`);
    assert.ok(mail, '카드뉴스 한 통');
    const links = [
      ...mail.text.matchAll(/\[(\d)장\]\(http:\/\/localhost:3999(\/api\/letter-images\/[^)]+)\)/g),
    ];
    assert.equal(links.length, 2, mail.text);
    const first = await fetch(`${api.baseUrl}${links[0]?.[2]}`);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('content-type'), 'image/png');
    const bad = String(links[0]?.[2]).replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    assert.equal((await fetch(`${api.baseUrl}${bad}`)).status, 404);

    const file = await fetch(`${api.baseUrl}/api/rooms/${r.id}/files?name=a.png`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', cookie: owner.header },
      body: png(9),
    });
    const fileItem = (await file.json()) as Json;
    const refused = await plan(r.id, owner, {
      itemVersionId: fileItem.versions[0].id,
      subject: '파일',
    });
    assert.equal(refused.status, 422, refused.text);
    assert.equal(refused.json().reason, 'not_publishable');
  });
});
