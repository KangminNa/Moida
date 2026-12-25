import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, mock, test } from 'node:test';
import type { ApiClient, ApiResult, TestUser } from '../../../testing/api-client';
import { type Computer, call, computer, grantsUntil, sharePair } from '../../../testing/share-pair';
import { Database, OutboxWorker } from '../../platform';
import { HubRelay } from '../link/hub-relay';
import { HubShareService } from './hub-share.service';

// 남의 컴퓨터를 허락받아 쓰기 (O5b 2026-12-23, docs/팀.md 7장): 민지의 컴퓨터를 관리자의 Moda가 쓴다.
// 허락은 컴퓨터의 주인만 주고 Moda에게 준 권한을 넘지 못한다. 허락이 없거나 끝났거나 거뒀으면 not_shared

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
const files = (folder: string, verb = 'list', args: Json = { path: folder }) => ({
  goal: '정산 파일 보기',
  scope: { hands: ['files'], folders: [folder] },
  steps: [{ kind: 'exact', hand: 'files', verb, args }],
});
const run = (script: Json, hubId = theirs.id, token = moda) =>
  call(api, token, 'hub_run', { hub_id: hubId, request_id: randomUUID(), wait_seconds: 0, script });
const reason = (got: Json) => got.error?.reason ?? JSON.stringify(got);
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

describe('허락하기 (api/hubs/:id/shares)', () => {
  test('컴퓨터의 주인만 준다. 관리자도 팀원의 컴퓨터는 허락하지 못한다', async () => {
    const res = await share(owner, { hand: 'files', target: '/work', mode: 'read' });
    assert.deepEqual([res.status, res.json().reason], [403, 'not_mine'], res.text);
  });

  test('Moda에게 준 권한을 넘거나, 셸을 하루보다 길게 주거나, 자기 자신에게는 422', async () => {
    const wrong: [Json, string][] = [
      [{ hand: 'files', target: '/etc', mode: 'read' }, 'over_grant'],
      [{ hand: 'files', target: '', mode: 'read' }, 'over_grant'],
      [{ hand: 'desktop', target: '', mode: 'write' }, 'over_grant'],
      [{ hand: 'shell', target: '/work', mode: 'write', until: null }, 'shell_term'],
      [{ hand: 'shell', target: '/work', mode: 'write', until: soon(30 * 3600_000) }, 'shell_term'],
      [{ hand: 'files', target: '/work', mode: 'read', until: soon(-1000) }, 'past_term'],
      [{ hand: 'files', target: '/work', mode: 'read', personId: pair.memberId }, 'person_unknown'],
      [{ hand: 'files', target: '/work', mode: 'read', personId: randomUUID() }, 'person_unknown'],
    ];
    for (const [body, why] of wrong) {
      const res = await share(member, body);
      assert.deepEqual([res.status, res.json().reason], [422, why], JSON.stringify(body));
    }
  });

  test('허락하면 앱에 바로 가고, 같은 것을 다시 주면 새 기한 하나만 남는다', async () => {
    ok(await share(member, { hand: 'files', target: '/work', mode: 'read' }), 201);
    const first = await grantsUntil(theirs.link, (d) => d.shares?.length === 1);
    assert.equal(first.shares[0].personId, null);
    const view = ok(
      await share(member, { hand: 'files', target: '/work', mode: 'write', until: null }),
      201,
    );
    assert.deepEqual(
      (view.shares as Json[]).map((s) => [s.hand, s.target, s.mode, s.until]),
      [['files', '/work', 'write', null]],
    );
    await clearShares();
  });
});

describe('허락받아 쓰기 (hub_run)', () => {
  test('허락이 없으면 not_shared, 있으면 시킨 사람과 함께 보낸다. 범위 밖은 그대로 막힌다', async () => {
    assert.equal(reason(await run(files('/work'))), 'not_shared');
    ok(await share(member, { hand: 'files', target: '/work/정산', mode: 'read' }), 201);
    assert.equal(reason(await run(files('/work'))), 'not_shared', '준 폴더보다 넓다');
    const sent = await run(files('/work/정산'));
    assert.ok(sent.id, JSON.stringify(sent));
    const { data } = await theirs.link.next('script');
    assert.deepEqual(data.guest, { personId: null });
    const seen = ok(await api.get(`/api/hubs/${theirs.id}`, member));
    assert.ok(seen.now?.guest?.name, JSON.stringify(seen.now));
    theirs.link.send('event', {
      scriptId: sent.id,
      kind: 'script.end',
      data: { status: 'done' },
    });
  });

  test('그 컴퓨터의 AI · 주인만 하는 동작은 허락이 있어도 안 된다', async () => {
    ok(await share(member, { hand: 'desktop', target: '', mode: 'read' }), 201);
    const doing = await call(api, moda, 'hub_do', {
      hub_id: theirs.id,
      request_id: randomUUID(),
      goal: '메모장에 적기',
    });
    assert.equal(reason(doing), 'guest_no_model');
    const intent = { ...files('/work/정산'), steps: [{ kind: 'intent', text: '알아서 해' }] };
    assert.equal(reason(await run(intent)), 'guest_no_model');
    ok(await share(member, { hand: 'shell', target: '/work', mode: 'write' }), 201);
    const start = {
      goal: '서버 켜 두기',
      scope: { hands: ['shell'], folders: ['/work'] },
      steps: [
        { kind: 'exact', hand: 'shell', verb: 'start', args: { cwd: '/work', command: 'sleep 9' } },
      ],
    };
    assert.equal(reason(await run(start)), 'owner_only');
  });

  test('한 사람이 남의 컴퓨터에 쌓는 것은 2개까지', async () => {
    const waits = [await run(files('/work/정산')), await run(files('/work/정산'))];
    for (const w of waits) assert.ok(w.id, JSON.stringify(w));
    assert.equal(reason(await run(files('/work/정산'))), 'busy');
    for (const w of waits)
      theirs.link.send('event', {
        scriptId: w.id,
        kind: 'script.end',
        data: { status: 'done' },
      });
  });

  test('기한이 지나면 · 앱에서 거두면 · 웹에서 거두면 바로 막힌다', async () => {
    const db = api.service(Database);
    await db.sql`
      UPDATE hub.shares SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 second'
      WHERE hub_id = ${theirs.id} AND revoked_at IS NULL`;
    assert.equal(reason(await run(files('/work/정산'))), 'not_shared', '기한');
    const give = async () =>
      ok(await share(member, { hand: 'files', target: '/work', mode: 'read' }), 201).shares.find(
        (s: Json) => s.target === '/work',
      ).id as string;
    const first = await give();
    await grantsUntil(theirs.link, (d) => d.shares?.some((s: Json) => s.id === first));
    theirs.link.send('share.off', { shareId: first });
    await grantsUntil(theirs.link, (d) => d.shares?.length === 0);
    assert.equal(reason(await run(files('/work'))), 'not_shared', '앱');
    const second = await give();
    const byAdmin = await post(`/api/hub-shares/${second}/revoke`, owner);
    assert.equal(byAdmin.status, 403, '받은 사람 · 관리자는 거두지 못한다');
    ok(await post(`/api/hub-shares/${second}/revoke`, member));
    assert.equal(reason(await run(files('/work'))), 'not_shared', '웹');
  });

  test('허락을 모르는 옛 앱에는 보내지 않는다 (old_app)', async () => {
    const old = await computer(api, member, `민지 옛 PC ${randomUUID().slice(0, 4)}`, {
      shares: undefined,
    });
    const body = { hand: 'files', target: '/work', mode: 'read' };
    ok(await post(`/api/hubs/${old.id}/grants`, member, body), 201);
    ok(await share(member, body, old.id), 201);
    assert.equal(reason(await run(files('/work'), old.id)), 'old_app');
    old.link.close();
  });
});

describe('팀에서 나가면', () => {
  test('받은 허락과 보낸 요청이 모두 끝나고 앱에도 알린다', async () => {
    const home = { hand: 'files', target: '/home', mode: 'read' };
    ok(await post(`/api/hubs/${mine.id}/grants`, owner, home), 201);
    ok(await share(owner, { ...home, personId: pair.memberId }, mine.id), 201);
    ok(
      await post(`/api/hubs/${mine.id}/share-requests`, member, {
        hand: 'desktop',
        mode: 'read',
        reason: '화면을 보려고',
      }),
      201,
    );
    await grantsUntil(mine.link, (d) => d.shares?.length === 1 && d.asks?.length === 1);
    // 알리지 못했으면 거두기도 되돌린다: 이벤트가 다시 올 때 앱에 알린다
    const call = mock.method(api.service(HubRelay), 'call', async () => {
      throw new Error('에이전트가 꺼졌다');
    });
    const [row] = await api.service(Database)
      .sql`SELECT space_id FROM hub.hubs WHERE id = ${mine.id}`;
    const revoke = api.service(HubShareService).revokeOf(String(row?.space_id), pair.memberId);
    await assert.rejects(revoke);
    call.mock.restore();
    assert.equal(ok(await api.get(`/api/hubs/${mine.id}`, owner)).shares.length, 1);
    ok(await post(`/api/members/${pair.memberId}/remove`, owner));
    const worker = api.service(OutboxWorker);
    for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
    const view = ok(await api.get(`/api/hubs/${mine.id}`, owner));
    assert.deepEqual([view.shares, view.asks], [[], []]);
    await grantsUntil(mine.link, (d) => d.shares?.length === 0 && d.asks?.length === 0);
  });
});
