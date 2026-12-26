import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { Database } from '../../platform';

// 배운 읽기 API 받아 두기 (2026-12-26, docs/허브.md 8o장): 앱이 보낸 것을 받아 적고 목록으로 답한다.
// 다시 붙은 앱이 되찾고, 다른 컴퓨터에는 가지 않고, 바꾸는 요청과 읽은 글은 받지 않는다

// biome-ignore lint/suspicious/noExplicitAny: 웹소켓 메시지를 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let token: string;
let hub: TestHub;
let other: TestHub;
let old: TestHub;

const PLAN = {
  method: 'GET',
  origin: 'https://mail.example.com',
  path: '/api/notes/{noteId}',
  body: null,
  slots: [
    { in: 'path', at: [2], fill: { is: 'input', name: 'noteId', type: 'text' } },
    { in: 'header', at: ['X-CSRF'], fill: { is: 'page', spot: { from: 'meta', name: 'csrf' } } },
  ],
  fields: [{ at: 'text', type: 'text' }],
};
const one = (over: Json = {}): Json => ({
  id: randomUUID(),
  site: 'mail.example.com',
  name: '쪽지 읽기',
  what: '쪽지 하나의 글',
  plan: PLAN,
  ...over,
});
const rows = (id: string) =>
  api.service(Database).sql<Json[]>`SELECT * FROM hub.site_apis WHERE id = ${id}`;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  token = await TestHub.device(api, owner, 'siteapi 노트북');
  hub = await TestHub.ready(api, token, { name: 'API 노트북', apisVersion: 'none' });
  assert.deepEqual((await hub.next('apis')).data.apis, []);
  const second = await TestHub.device(api, owner, 'siteapi 데스크톱');
  other = await TestHub.ready(api, second, { name: 'API 데스크톱', apisVersion: 'none' });
  await other.next('apis');
  const third = await TestHub.device(api, owner, 'siteapi 옛 앱');
  old = await TestHub.ready(api, third, { name: 'API 옛 앱' });
});

after(() => {
  for (const h of [hub, other, old]) h.close();
  return api.close();
});

describe('배운 읽기 API', () => {
  test('받아 적고 목록으로 답하고, 다시 배우면 바꾸고, 지우면 뺀다', async () => {
    const a = one();
    hub.send('site.api', a);
    const first = (await hub.next('apis')).data;
    assert.deepEqual(first.apis, [a]);
    hub.send('site.api', { ...a, what: '다시 배움' });
    const second = (await hub.next('apis')).data;
    assert.equal(second.apis[0].what, '다시 배움');
    assert.notEqual(second.version, first.version);

    const b = one({ what: '새 앱에서 배움' });
    hub.send('site.api', b);
    assert.deepEqual((await hub.next('apis')).data.apis, [b], '같은 이름은 새것 하나만');

    hub.send('site.api.off', { id: b.id });
    assert.deepEqual((await hub.next('apis')).data.apis, []);
    assert.ok((await rows(b.id))[0]?.removed_at, '행은 남는다');
    hub.send('site.api.off', { id: randomUUID() });
    assert.deepEqual((await hub.next('apis')).data.apis, [], '없는 것은 그대로');
  });

  test('다시 붙은 앱이 되찾고, 다른 컴퓨터는 고치거나 받지 못한다', async () => {
    const a = one({ name: '되찾기' });
    hub.send('site.api', a);
    const { version } = (await hub.next('apis')).data;
    other.send('site.api', { ...a, what: '남의 것' });
    await other.next('error');
    other.send('site.api.off', { id: a.id });
    assert.deepEqual((await other.next('apis')).data.apis, []);
    const [row] = await rows(a.id);
    assert.deepEqual([row?.what, row?.removed_at], [a.what, null]);

    hub.close();
    hub = await TestHub.ready(api, token, { name: 'API 노트북', apisVersion: 'none' });
    const back = (await hub.next('apis')).data;
    assert.deepEqual([back.version, back.apis.length], [version, 1]);
  });

  test('바꾸는 메서드 · 읽은 글 · 페이지의 값 · 다른 모양은 받지 않는다', async () => {
    const page = { from: 'meta', name: 'csrf', value: 'secret' };
    const slot = { in: 'header', at: ['X'], fill: { is: 'page', spot: page } };
    for (const bad of [
      one({ plan: { ...PLAN, method: 'DELETE' } }),
      one({ plan: { ...PLAN, origin: 'https://mail.example.com/x' } }),
      one({ plan: { ...PLAN, answer: '본문' } }),
      one({ plan: { ...PLAN, slots: [slot] } }),
      one({ read: '본문' }),
      one({ name: '가'.repeat(41) }),
    ]) {
      hub.send('site.api', bad);
      await hub.next('error');
      assert.equal((await rows(bad.id)).length, 0);
    }
  });
});
