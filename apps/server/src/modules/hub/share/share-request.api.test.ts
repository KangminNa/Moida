import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { type ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { type Computer, call, grantsUntil, sharePair } from '../../../testing/share-pair';

// 허락 요청 (O5b 2026-12-23, docs/팀.md 7장): Moda는 알리기만 하고 사람이 보낸다. 답은 컴퓨터의 주인만

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let pair: Awaited<ReturnType<typeof sharePair>>;
let api: ApiClient;
let owner: TestUser;
let member: TestUser;
let mine: Computer;
let theirs: Computer;
let moda: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}
const post = (path: string, who: TestUser, body: Json = {}) => api.request('POST', path, who, body);
const soon = (ms = 3600_000) => new Date(Date.now() + ms).toISOString();
const share = (who: TestUser, body: Json, hubId = theirs.id) =>
  post(`/api/hubs/${hubId}/shares`, who, { personId: null, until: soon(), ...body });
const liveShares = async (who: TestUser): Promise<Json[]> =>
  ok(await api.get(`/api/hubs/${theirs.id}`, who)).shares;

async function clearShares(): Promise<void> {
  for (const s of await liveShares(member))
    ok(await post(`/api/hub-shares/${s.id}/revoke`, member));
}

before(async () => {
  pair = await sharePair();
  ({ api, owner, member, mine, theirs, moda } = pair);
});
after(() => pair.close());

describe('보는 사람', () => {
  test('방문자와 write 기기는 읽지도 요청하지도 답하지도 못한다 (403)', async () => {
    const { chatId } = pair;
    const token = await api.connectDevice(owner, '쓰기 기기');
    const both: Record<string, string>[] = [{}, { authorization: `Bearer ${token}` }];
    for (const headers of both) {
      const go = (method: string, path: string, body?: Json) =>
        api.request(method, path, TestUser.visitor, body, headers);
      assert.equal((await go('GET', `/api/share-requests?chat=${chatId}`)).status, 403);
      const asked = { hand: 'files', mode: 'read', reason: '보려고' };
      assert.equal((await go('POST', `/api/hubs/${theirs.id}/share-requests`, asked)).status, 403);
    }
  });
});

describe('요청하기 (hub_share_ask · api/share-requests)', () => {
  const wish = { hand: 'files', target: '/work', mode: 'write', reason: '정산표를 고쳐요' };
  const cards = async () =>
    ok(await api.get(`/api/share-requests?chat=${pair.chatId}`, owner)).requests as Json[];
  const askWith = (body: Json) => call(api, moda, 'hub_share_ask', { hub_id: theirs.id, ...body });

  test('Moda는 알리기만 하고, 사람이 보내야 컴퓨터의 주인에게 간다', async () => {
    const draft = await askWith(wish);
    assert.equal(draft.status, 'draft', JSON.stringify(draft));
    assert.equal((await askWith(wish)).id, draft.id, '같은 것은 하나');
    assert.deepEqual(
      (await cards()).map((c) => [c.id, c.mine, c.term]),
      [[draft.id, true, 'today']],
    );
    assert.deepEqual(ok(await api.get(`/api/hubs/${theirs.id}`, member)).asks, []);
    assert.equal((await post(`/api/share-requests/${draft.id}/send`, member)).status, 403);
    assert.equal(
      ok(await post(`/api/share-requests/${draft.id}/send`, owner, { term: 'hour' })).status,
      'asked',
    );
    assert.equal((await post(`/api/share-requests/${draft.id}/send`, owner)).status, 409);
    const told = await grantsUntil(theirs.link, (d) => d.asks?.length === 1);
    assert.deepEqual([told.asks[0].id, told.asks[0].term], [draft.id, 'hour']);
    const seen = ok(await api.get(`/api/hubs/${theirs.id}`, member)).asks as Json[];
    assert.equal(seen[0]?.reason, wish.reason);
  });

  test('주인만 답하고, 줄여서 허락할 수 있고, 두 번 답하지 못한다', async () => {
    const [card] = await cards();
    const allow = (who: TestUser, body: Json) =>
      post(`/api/share-requests/${card?.id}/allow`, who, body);
    const narrow = { target: '/work/정산', mode: 'read', until: soon() };
    assert.equal((await allow(owner, narrow)).status, 403);
    assert.equal((await allow(member, { ...narrow, target: '/etc' })).json().reason, 'over_grant');
    const view = ok(await allow(member, narrow));
    assert.deepEqual(
      (view.shares as Json[]).map((s) => [s.target, s.mode]),
      [['/work/정산', 'read']],
    );
    assert.deepEqual(view.asks, []);
    assert.equal((await cards())[0]?.status, 'allowed');
    assert.equal((await allow(member, narrow)).status, 409);
    assert.equal((await post(`/api/share-requests/${card?.id}/deny`, member)).status, 409);
    await clearShares();
  });

  test('웹에서 바로 요청하기: 같은 것은 409, 내 컴퓨터는 own_hub, 셸은 계속이 없다. 거절', async () => {
    const path = `/api/hubs/${theirs.id}/share-requests`;
    const asked = ok(await post(path, owner, wish), 201);
    assert.equal((await post(path, owner, wish)).status, 409);
    const shell = await post(path, owner, { ...wish, hand: 'shell', term: 'open' });
    assert.equal(shell.json().reason, 'shell_term');
    const own = await post(`/api/hubs/${mine.id}/share-requests`, owner, wish);
    assert.equal(own.json().reason, 'own_hub');
    ok(await post(`/api/share-requests/${asked.id}/deny`, member));
    assert.deepEqual(ok(await api.get(`/api/hubs/${theirs.id}`, member)).asks, []);
  });

  test('주인이 스스로 같은 것을 허락하면 기다리던 요청도 끝난다', async () => {
    ok(await post(`/api/hubs/${theirs.id}/share-requests`, owner, wish), 201);
    const view = ok(await share(member, { hand: 'files', target: '/work', mode: 'write' }), 201);
    assert.deepEqual(view.asks, []);
    await clearShares();
  });

  test('관리자의 컴퓨터로 온 요청은 알림에 뜨고, 답하면 읽음이 된다', async () => {
    const body = { hand: 'files', target: '/home', mode: 'read' };
    ok(await post(`/api/hubs/${mine.id}/grants`, owner, body), 201);
    const asked = ok(
      await post(`/api/hubs/${mine.id}/share-requests`, member, { ...body, reason: '견적서' }),
      201,
    );
    const unread = async () => {
      const { notifications } = ok(await api.get('/api/notifications', owner)) as unknown as {
        notifications: { kind: string; read: boolean }[];
      };
      return notifications.filter((n) => n.kind === 'hub.share' && !n.read).length;
    };
    assert.equal(await unread(), 1);
    ok(
      await post(`/api/share-requests/${asked.id}/allow`, owner, {
        target: '/home',
        mode: 'read',
        until: null,
      }),
    );
    assert.equal(await unread(), 0);
  });
});
