import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { MemberSite } from '../../../testing/member-site';
import { OutboxWorker } from '../../platform';
import { type CardFrame, CardRenderGateway, type CardSlots } from './card-render.gateway';

// 카드뉴스 (작업장 W4b, docs/작업장.md 15.2): 카드뉴스 템플릿의 슬롯을 장마다 채우면 서버 브라우저가 PNG로 찍는다.
// 시험은 진짜 서버 브라우저 없이 CardRenderGateway.render를 바꿔 낀다 (꺼짐만 진짜 길로).
//   방문자 401 · 보기 권한 403 · 편집 권한 이상이 만들고 · 장마다 ?page=N · 슬롯 · 장 수 · 템플릿 종류는 422 ·
//   에이전트는 작업이 고른 템플릿만 · 같은 request_id는 한 번

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: MemberSite;
let worker: OutboxWorker;
let runner: string;
let render: CardRenderGateway;
/** 마지막으로 찍으라고 받은 것 */
let shot: { frame: CardFrame; cards: readonly CardSlots[] } | null = null;
const PNG = (n: number) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(`장 ${n} ${randomUUID()}`),
  ]);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function call(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as {
    isError?: boolean;
    structuredContent?: Json;
    content?: { text: string }[];
  };
  if (result.isError) return { error: result.content?.map((c) => c.text).join(' ') ?? '' };
  return result.structuredContent ?? {};
}

async function room(): Promise<Json> {
  const body = {
    requestId: randomUUID(),
    kind: 'design',
    name: `카드 ${randomUUID().slice(0, 6)}`,
  };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}

async function cardTemplate(): Promise<Json> {
  return ok(
    await api.request('POST', '/api/templates', owner, {
      requestId: randomUUID(),
      kind: 'card',
      name: `카드 ${randomUUID().slice(0, 4)}`,
      html: '<h1 data-slot="title">제목</h1><img data-slot="photo" data-slot-type="image">',
      css: 'h1{font-size:64px}',
      width: 1080,
      height: 1350,
    }),
    201,
  );
}

/** 작업에 그림 파일 하나 → 그 버전 id */
async function image(roomId: string): Promise<string> {
  const res = await fetch(`${api.baseUrl}/api/rooms/${roomId}/files?name=photo.png`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', cookie: owner.header },
    body: PNG(0),
  });
  const json = (await res.json()) as Json;
  assert.equal(res.status, 201, JSON.stringify(json));
  return json.versions[0].id;
}

const cards = (roomId: string, who: TestUser, body: Json) =>
  api.request('POST', `/api/rooms/${roomId}/cards`, who, { requestId: randomUUID(), ...body });

/** 그 작업에 role로 참여한 회원 */
async function member(roomId: string, role: string): Promise<TestUser> {
  const name = `${role}${randomUUID().slice(0, 6)}`;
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
  const token = String(new URL(sent.link, 'http://x').searchParams.get('t'));
  ok(await api.request('POST', '/api/w/invites/accept', user, { token }));
  return user;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await MemberSite.open(api, owner);
  worker = api.service(OutboxWorker);
  render = api.service(CardRenderGateway);
  const name = `card-runner-${randomUUID().slice(0, 6)}`;
  runner = await api.connectDevice(owner, name);
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === name) as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
});
after(async () => {
  await api.close();
});

describe('카드뉴스 (W4b)', () => {
  test('서버 브라우저가 꺼져 있으면 502 browser_off', async () => {
    const r = await room();
    const t = await cardTemplate();
    render.reachable = async () => false;
    const off = await cards(r.id, owner, {
      title: '꺼짐',
      templateId: t.id,
      cards: [{ slots: { title: '안녕' } }],
    });
    assert.equal(off.status, 502, off.text);
    assert.equal(off.json().reason, 'browser_off');
  });

  test('관리자 · 편집 회원이 찍고, 장마다 내려받고, 새 버전은 마지막 템플릿으로, 틀리면 422', async () => {
    render.render = async (frame, slots) => {
      shot = { frame, cards: slots };
      return slots.map((_, i) => PNG(i + 1));
    };
    const r = await room();
    const t = await cardTemplate();
    const photo = await image(r.id);
    const one = { title: 'x', templateId: t.id, cards: [{ slots: {} }] };
    assert.equal((await cards(r.id, TestUser.visitor, one)).status, 401);
    const viewer = await member(r.id, 'view');
    const editor = await member(r.id, 'edit');
    const denied = await cards(r.id, viewer, one);
    assert.equal(denied.status, 403, denied.text);

    assert.equal((await api.get(`/api/rooms/${r.id}/card-templates`, viewer)).status, 403);
    const choices = ok(await api.get(`/api/rooms/${r.id}/card-templates`, editor));
    const choice = choices.templates.find((c: Json) => c.id === t.id);
    assert.deepEqual(choice.slots, [
      { name: 'title', type: 'text' },
      { name: 'photo', type: 'image' },
    ]);
    assert.equal(choice.picked, false);

    const made = ok(
      await cards(r.id, editor, {
        title: '봄 소식',
        templateId: t.id,
        cards: [{ slots: { title: '첫 장', photo } }, { slots: { title: '둘째 장' } }],
      }),
      201,
    );
    assert.equal(made.kind, 'card');
    const [v1] = made.versions;
    assert.equal(v1.n, 1);
    assert.equal(v1.mime, 'image/png');
    assert.equal(v1.templateVersionId, t.versions[0].id);
    assert.equal(v1.templateId, t.id);
    assert.deepEqual(v1.cardSlots.cards[1], { slots: { title: '둘째 장' } });
    assert.deepEqual(
      v1.pages.map((p: Json) => [p.page, p.width, p.height]),
      [
        [1, 1080, 1350],
        [2, 1080, 1350],
      ],
    );
    assert.equal(shot?.frame.width, 1080);
    const first = shot?.cards[0] as Json;
    assert.deepEqual(first.title, { text: '첫 장' });
    assert.match(first.photo.image, /^data:image\/png;base64,/);

    const page2 = await fetch(`${api.baseUrl}/api/room-versions/${v1.id}/file?page=2`, {
      headers: { cookie: viewer.header },
    });
    assert.equal(page2.status, 200);
    assert.equal(page2.headers.get('content-type'), 'image/png');
    assert.match(Buffer.from(await page2.arrayBuffer()).toString(), /장 2/);
    const page3 = await api.get(`/api/room-versions/${v1.id}/file?page=3`, owner);
    assert.equal(page3.status, 404);

    const v2 = ok(
      await api.request('POST', `/api/room-items/${made.id}/cards`, owner, {
        requestId: randomUUID(),
        cards: [{ slots: { title: '고친 첫 장' } }],
        note: '제목만',
      }),
      201,
    );
    assert.deepEqual(
      v2.versions.map((v: Json) => [v.n, v.pages.length]),
      [
        [2, 1],
        [1, 2],
      ],
    );

    const bad = async (body: Json, reason: string) => {
      const res = await cards(r.id, owner, { title: 'x', templateId: t.id, ...body });
      assert.equal(res.status, 422, res.text);
      assert.equal(res.json().reason, reason);
    };
    await bad({ cards: [] }, 'card_pages');
    await bad({ cards: [{ slots: { body: '없는 슬롯' } }] }, 'card_slot');
    await bad({ cards: [{ slots: { photo: randomUUID() } }] }, 'card_slot');
    await bad({ cards: [{ slots: { photo: '그림 아님' } }] }, 'card_slot');
    const post = ok(
      await api.request('POST', '/api/templates', owner, {
        requestId: randomUUID(),
        kind: 'post',
        name: `글 ${randomUUID().slice(0, 4)}`,
      }),
      201,
    );
    await bad({ templateId: post.id, cards: [{ slots: {} }] }, 'card_template');
    const article = ok(
      await api.request('POST', `/api/rooms/${r.id}/posts`, owner, {
        requestId: randomUUID(),
        title: '글',
        body: '본문',
      }),
      201,
    );
    const kind = await api.request('POST', `/api/room-items/${article.id}/cards`, owner, {
      requestId: randomUUID(),
      templateId: t.id,
      cards: [{ slots: {} }],
    });
    assert.equal(kind.status, 422, kind.text);
    assert.equal(kind.json().reason, 'item_kind');
  });

  test('에이전트 room_card: 작업이 고른 템플릿만, 같은 request_id는 한 번', async () => {
    render.render = async (_frame, slots) => slots.map((_, i) => PNG(i + 1));
    const r = await room();
    const t = await cardTemplate();
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '카드뉴스 만들어 줘',
        roomId: r.id,
      }),
      201,
    );
    let job: Json | undefined;
    for (let i = 0; i < 5 && !job; i++) {
      const { jobs } = await call(runner, 'next_jobs', { limit: 5 });
      job = (jobs as Json[]).find((j) => j.task.payload.chat?.chatId === chat.id);
      if (!job) for (let k = 0; k < 200 && (await worker.tick()) > 0; k++);
    }
    assert.ok(job, '일을 빌리지 못했다');
    const args = {
      request_id: randomUUID(),
      title: '에이전트 카드',
      template_id: t.id,
      cards: [{ slots: { title: '한 장' } }],
    };
    assert.match((await call(job.run_token, 'room_card', args)).error, /고른 템플릿만/);
    ok(await api.request('PUT', `/api/rooms/${r.id}/templates`, owner, { templateIds: [t.id] }));
    const made = await call(job.run_token, 'room_card', args);
    assert.equal(made.error, undefined, JSON.stringify(made));
    assert.equal(made.n, 1);
    assert.deepEqual(made.pages, [
      { page: 1, width: 1080, height: 1350, bytes: made.pages[0].bytes },
    ]);
    const again = await call(job.run_token, 'room_card', args);
    assert.equal(again.item_id, made.item_id);
    const detail = ok(await api.get(`/api/room-items/${made.item_id}`, owner));
    assert.equal(detail.versions.length, 1);
    assert.equal(detail.versions[0].byKind, 'agent');
  });
});
