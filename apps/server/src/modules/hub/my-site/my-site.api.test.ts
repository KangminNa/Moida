import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import type { ApiClient, ApiResult, TestUser } from '../../../testing/api-client';
import { type Computer, call, sharePair } from '../../../testing/share-pair';
import { Database } from '../../platform';

// 컴퓨터마다 사람이 더한 사이트 (docs/MCP.md 13장): 그 컴퓨터를 쓰는 사람만 더하고 뺀다. 이름과 주소만 남는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let pair: Awaited<ReturnType<typeof sharePair>>;
let api: ApiClient;
let mine: Computer;
let theirs: Computer;

const ok = (res: ApiResult, status = 200): Json => {
  assert.equal(res.status, status, res.text);
  return res.json();
};
const post = (path: string, who: TestUser, body: Json = {}) => api.request('POST', path, who, body);
const add = (hub: Computer, who: TestUser, body: Json) =>
  post(`/api/hubs/${hub.id}/sites`, who, body);
const names = (view: Json) => (view.sites as Json[]).map((s) => s.name);

before(async () => {
  pair = await sharePair();
  ({ api, mine, theirs } = pair);
});
after(() => pair.close());

describe('더한 사이트', () => {
  test('주소의 ?와 # 뒤는 버리고, 같은 사이트는 409, 빼면 다시 더할 수 있다', async () => {
    const url = 'mail.example.com/inbox?token=secret#x';
    const made = ok(await add(mine, pair.owner, { name: ' 회사  메일 ', url }), 201);
    const [site] = made.sites as Json[];
    assert.deepEqual(
      [site?.name, site?.url, site?.site, site?.reads, site?.watchMinutes],
      ['회사 메일', 'https://mail.example.com/inbox', 'mail.example.com', [], null],
    );
    assert.equal((await add(mine, pair.owner, { url: 'http://mail.example.com' })).status, 409);
    for (const bad of ['javascript:alert(1)', 'https://a:b@example.com', 'file:///etc', ' '])
      assert.ok([400, 422].includes((await add(mine, pair.owner, { url: bad })).status), bad);
    ok(await post(`/api/hub-sites/${site?.id}/remove`, pair.owner));
    const again = ok(await add(mine, pair.owner, { url: 'http://mail.example.com:8080' }), 201);
    assert.deepEqual(names(again), ['mail.example.com:8080']);
  });

  test('그 컴퓨터를 쓰는 사람만: 관리자도 남의 컴퓨터에는 더하지 못한다', async () => {
    assert.equal((await add(theirs, pair.owner, { url: 'a.example.com' })).status, 403);
    assert.equal((await add(mine, pair.member, { url: 'a.example.com' })).status, 403);
    const made = ok(await add(theirs, pair.member, { name: '쪽지', url: 'a.example.com' }), 201);
    const site = (made.sites as Json[])[0];
    assert.equal((await post(`/api/hub-sites/${site?.id}/remove`, pair.owner)).status, 403);
    assert.equal((await post(`/api/hub-sites/${randomUUID()}/remove`, pair.owner)).status, 404);
  });

  test('앱은 자기 컴퓨터의 것을 보고 더하고 뺀다. 배운 읽기와 새것 확인이 함께 보인다', async () => {
    const hubId = theirs.id;
    const db = api.service(Database);
    await db.sql`
      INSERT INTO hub.site_apis (id, space_id, hub_id, site, name, what, plan)
      SELECT gen_random_uuid(), space_id, id, 'a.example.com', '쪽지 읽기', '쪽지 목록', '{}' FROM hub.hubs WHERE id = ${hubId}`;
    const here = await call(api, theirs.token, 'sites_here', {});
    assert.deepEqual(names(here), ['쪽지']);
    assert.deepEqual(here.sites[0].reads, ['쪽지 읽기']);
    const made = await call(api, theirs.token, 'site_add', { url: 'https://b.example.com' });
    assert.deepEqual(names(made), ['쪽지', 'b.example.com']);
    const other = await call(api, mine.token, 'site_remove', { site_id: made.sites[1].id });
    assert.ok(other.error, '다른 컴퓨터의 것');
    const left = await call(api, theirs.token, 'site_remove', { site_id: made.sites[1].id });
    assert.deepEqual(names(left), ['쪽지']);
  });

  test('팀원의 앱은 서비스의 이름과 상태만 본다. 찾고 더하는 것은 관리자', async () => {
    const seen = await call(api, theirs.token, 'services_here', {});
    assert.equal(seen.can_add, false);
    assert.ok((await call(api, theirs.token, 'service_find', { q: 'notion' })).error);
    assert.equal((await call(api, mine.token, 'services_here', {})).can_add, true);
  });

  test('Moda는 hub_list로 이름과 주소를 안다', async () => {
    const list = await call(api, pair.moda, 'hub_list', {});
    const hub = (list.hubs as Json[]).find((h) => h.id === mine.id);
    assert.deepEqual(names(hub as Json), ['mail.example.com:8080']);
  });
});
