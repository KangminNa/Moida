import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import type { ApiClient, ApiResult, TestUser } from '../../../testing/api-client';
import { type Computer, call, sharePair } from '../../../testing/share-pair';

// 누구의 컴퓨터가 보이는가 (2026-12-26, docs/팀.md 1장): 관리자는 모두, 다른 사람은 자기 것과 허락받은 것만.
// 허락받은 컴퓨터에서도 권한의 폴더 · 도는 명령 · 남이 시킨 일은 빠지고, 나머지는 이름과 주인뿐이다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

/** 관리자의 컴퓨터에만 있는 말. 팀원에게 가는 어느 응답에도 없어야 한다 */
const SECRETS = ['/work/비밀폴더', 'pnpm 비밀명령', '비밀 목표', '현우만 보는 폴더'];

let pair: Awaited<ReturnType<typeof sharePair>>;
let api: ApiClient;
let owner: TestUser;
let member: TestUser;
let other: TestUser;
let otherId: string;
/** 관리자의 컴퓨터 */
let boss: Computer;
/** 민지의 컴퓨터 */
let own: Computer;
/** 민지의 Moda (자기 컴퓨터에서 빌린 일의 토큰) */
let herModa: string;
let bossScript: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}
const post = (path: string, who: TestUser, body: Json = {}) => api.request('POST', path, who, body);
const soon = (ms = 3600_000) => new Date(Date.now() + ms).toISOString();
const share = async (personId: string, target: string, until = soon()): Promise<void> => {
  const body = { personId, hand: 'files', target, mode: 'read', until };
  ok(await post(`/api/hubs/${boss.id}/shares`, owner, body), 201);
};
const revokeAll = async (): Promise<void> => {
  for (const s of ok(await api.get(`/api/hubs/${boss.id}`, owner)).shares as Json[])
    ok(await post(`/api/hub-shares/${s.id}/revoke`, owner));
};
const run = async (token: string, goal: string, folder: string): Promise<string> => {
  const got = await call(api, token, 'hub_run', {
    hub_id: boss.id,
    request_id: randomUUID(),
    wait_seconds: 0,
    script: {
      goal,
      scope: { hands: ['files'], folders: [folder] },
      steps: [{ kind: 'exact', hand: 'files', verb: 'list', args: { path: folder } }],
    },
  });
  assert.ok(got.id, JSON.stringify(got));
  return String(got.id);
};
/** 관리자의 컴퓨터에서 도는 명령의 수 */
const procs = async (): Promise<number> =>
  ok(await api.get(`/api/hubs/${boss.id}`, owner)).procs.length;
const ids = (rows: Json[]) => rows.map((r) => r.id).sort();
/** 이 시험의 두 컴퓨터만 (다른 시험이 남긴 컴퓨터가 같은 DB에 있다) */
const ours = (rows: Json[]) => ids(rows.filter((r) => r.id === boss.id || r.id === own.id));
function clean(value: unknown): void {
  const text = JSON.stringify(value);
  for (const word of SECRETS) assert.ok(!text.includes(word), `${word}: ${text}`);
}

before(async () => {
  pair = await sharePair();
  ({ api, owner, member, mine: boss, theirs: own } = pair);
  ({ user: other, id: otherId } = await api.joinMember(owner, '현우'));
  for (const target of ['/work', '/work/비밀폴더', '/work/현우만 보는 폴더'])
    ok(
      await post(`/api/hubs/${boss.id}/grants`, owner, { hand: 'files', target, mode: 'read' }),
      201,
    );
  boss.link.send('state', {
    l2: { ready: true, model: null },
    procs: [{ id: 'p1', name: '개발 서버', command: 'pnpm 비밀명령', startedAt: soon(0) }],
  });
  for (let i = 0; i < 100 && (await procs()) === 0; i++)
    await new Promise((r) => setTimeout(r, 50));
  assert.equal(await procs(), 1);
  bossScript = await run(pair.moda, '비밀 목표', '/work/비밀폴더');
  const chat = ok(
    await post('/api/chats', member, {
      requestId: randomUUID(),
      message: '관리자 PC의 정산 폴더를 봐 줘',
      target: own.id,
    }),
    201,
  );
  const got = await call(api, own.token, 'next_jobs', {
    tools: ['claude'],
    own_logins: ['claude'],
    wait_seconds: 0,
    limit: 10,
  });
  const job = (got.jobs as Json[]).find((j) => j.task.payload?.chat?.chatId === chat.id);
  assert.ok(job, JSON.stringify(got));
  herModa = String(job.run_token);
});
after(() => pair.close());

describe('허락이 없을 때', () => {
  test('팀원과 그 Moda는 자기 컴퓨터만 보고, 나머지는 이름과 주인뿐이다', async () => {
    const views = [
      ok(await api.get('/api/hubs', member)),
      await call(api, herModa, 'hub_list', {}),
    ];
    for (const view of views) {
      assert.deepEqual(ids(view.hubs), [own.id]);
      const row = (view.others as Json[]).find((h) => h.id === boss.id);
      assert.deepEqual(Object.keys(row ?? {}).sort(), [
        'asks',
        'id',
        'name',
        'ownerId',
        'ownerName',
      ]);
      assert.deepEqual([row?.ownerId, row?.asks], [null, []]);
      clean(view);
    }
  });

  test('번호를 알아도 컴퓨터 · 그곳의 일은 열리지 않는다', async () => {
    const res = await api.get(`/api/hubs/${boss.id}`, member);
    assert.deepEqual([res.status, res.json().reason], [403, 'not_shared'], res.text);
    assert.deepEqual(ok(await api.get(`/api/hubs/${boss.id}/scripts`, member)).scripts, []);
    const script = await api.get(`/api/hub-scripts/${bossScript}`, member);
    assert.equal(script.status, 404, script.text);
    clean([res.text, script.text]);
  });

  test('요청하면 내가 보낸 요청만 보인다', async () => {
    const wish = { hand: 'files', target: '/work', mode: 'read', term: 'today', reason: '정산' };
    ok(await post(`/api/hubs/${boss.id}/share-requests`, member, wish), 201);
    const asksOf = async (who: TestUser) =>
      (ok(await api.get('/api/hubs', who)).others as Json[])
        .find((h) => h.id === boss.id)
        ?.asks.map((a: Json) => a.reason);
    assert.deepEqual(await asksOf(member), ['정산']);
    assert.deepEqual(await asksOf(other), []);
  });
});

test('관리자와 그 Moda는 모두 본다', async () => {
  const web = ok(await api.get('/api/hubs', owner));
  const tool = await call(api, pair.moda, 'hub_list', {});
  for (const view of [web, tool]) {
    assert.deepEqual(ours(view.hubs), [boss.id, own.id].sort());
    assert.deepEqual(view.others, []);
  }
  const mine = (web.hubs as Json[]).find((h) => h.id === boss.id);
  assert.equal(mine?.now?.goal, '비밀 목표');
  assert.equal(mine?.procs.length, 1);
  assert.ok(ok(await api.get(`/api/hub-scripts/${bossScript}`, owner)).id);
});

describe('허락받은 뒤', () => {
  test('받은 허락과 내가 시킨 일만 보이고, 권한 · 명령 · 남의 허락 · 남의 일은 빠진다', async () => {
    await share(pair.memberId, '/work');
    await share(otherId, '/work/현우만 보는 폴더');
    const before = ok(await api.get(`/api/hubs/${boss.id}`, member));
    assert.deepEqual([before.now, before.busy, before.online], [null, true, true]);
    const script = await run(herModa, '정산 폴더 보기', '/work');
    const list = ok(await api.get('/api/hubs', member));
    const tool = await call(api, herModa, 'hub_list', {});
    const one = ok(await api.get(`/api/hubs/${boss.id}`, member));
    for (const view of [list, tool]) assert.deepEqual(ids(view.hubs), [boss.id, own.id].sort());
    for (const hub of [list, tool]
      .map((v) => v.hubs.find((h: Json) => h.id === boss.id))
      .concat(one)) {
      assert.deepEqual(
        hub.shares.map((s: Json) => s.target),
        ['/work'],
      );
      assert.deepEqual([hub.grants, hub.waits, hub.procs], [[], [], []]);
      assert.equal(hub.now?.scriptId, script);
    }
    const scripts = ok(await api.get(`/api/hubs/${boss.id}/scripts`, member)).scripts as Json[];
    assert.deepEqual(ids(scripts), [script]);
    ok(await api.get(`/api/hub-scripts/${script}`, member));
    assert.equal((await api.get(`/api/hub-scripts/${bossScript}`, member)).status, 404);
    assert.equal((await api.get(`/api/hub-scripts/${script}`, other)).status, 404);
    clean([before, list, tool, one, scripts]);
  });

  test('거두거나 기한이 지나면 목록에서 빠진다', async () => {
    const sees = async () =>
      ids(ok(await api.get('/api/hubs', member)).hubs as Json[]).includes(boss.id);
    await revokeAll();
    assert.equal(await sees(), false);
    await share(pair.memberId, '/work', soon(1500));
    assert.equal(await sees(), true);
    for (let i = 0; i < 100 && (await sees()); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(await sees(), false);
    assert.equal((await api.get(`/api/hubs/${boss.id}`, member)).status, 403);
  });
});

test('컴퓨터가 없는 팀원도 요청할 컴퓨터의 이름은 본다', async () => {
  const view = ok(await api.get('/api/hubs', other));
  assert.deepEqual(view.hubs, []);
  assert.deepEqual(ours(view.others), [boss.id, own.id].sort());
  clean(view);
});
