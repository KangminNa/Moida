import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { type ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { type Computer, sharePair } from '../../../testing/share-pair';

// 웹에서 고른 저장소를 그 컴퓨터로 (2026-12-30, docs/허브.md 5d-8): 누른 것은 github.press로 앱에, 앱의 모습은 메모리에만

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let pair: Awaited<ReturnType<typeof sharePair>>;
let api: ApiClient;
let owner: TestUser;
let member: TestUser;
let mine: Computer;
let theirs: Computer;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}
const REPO = {
  ...{ name: 'my-team/shop-web', closed: true, about: '쇼핑몰 화면' },
  ...{ at: '2026-12-30T07:00:00Z', here: null },
};
const state = (more: Json = {}): Json => ({
  ...{ account: { state: 'in', code: null, error: null }, repos: [REPO], loading: false },
  ...{ more: false, error: null, home: '~/code', get: null },
  ...more,
});
const GET = {
  ...{ name: REPO.name, to: '~/code/shop-web', own: false, step: 'receive', percent: 40 },
  ...{ error: null, free: null, folder: null, projectId: null, note: null },
};
const look = (who: TestUser, hub: Computer) => api.get(`/api/hubs/${hub.id}/repos`, who);
const press = (who: TestUser, hub: Computer, body: Json) =>
  api.request('POST', `/api/hubs/${hub.id}/repos`, who, body);

/** 누르고, 앱이 답한다 */
async function pressed(who: TestUser, hub: Computer, body: Json, answer: Json): Promise<Json> {
  const [res] = await Promise.all([
    press(who, hub, body),
    hub.link.next('github.press').then((m) => {
      assert.deepEqual(m.data, body);
      hub.link.send('github.state', answer);
    }),
  ]);
  return ok(res);
}
async function until(who: TestUser, hub: Computer, fits: (v: Json) => boolean): Promise<Json> {
  let view: Json = {};
  for (let i = 0; i < 100; i += 1) {
    view = ok(await look(who, hub));
    if (fits(view)) return view;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`기다린 모습이 아니다: ${JSON.stringify(view)}`);
}

before(async () => {
  pair = await sharePair();
  ({ api, owner, member, mine, theirs } = pair);
});
after(() => pair.close());

describe('그 컴퓨터로 저장소 받기 (api/hubs/:id/repos)', () => {
  test('방문자는 막고, 남의 컴퓨터는 관리자도 보거나 누르지 못한다', async () => {
    assert.equal((await look(TestUser.visitor, mine)).status, 403);
    for (const [who, hub] of [
      [owner, theirs],
      [member, mine],
    ] as const) {
      assert.equal((await look(who, hub)).status, 403);
      assert.equal((await press(who, hub, { do: 'look' })).status, 403);
    }
    await assert.rejects(theirs.link.next('github.press', 200));
  });

  test('누르면 앱에 가고 앱의 모습이 돌아온다. 팀원도 자기 컴퓨터는 된다', async () => {
    assert.deepEqual(ok(await look(owner, mine)), { online: true, state: null });
    assert.deepEqual(await pressed(owner, mine, { do: 'look' }, state()), {
      online: true,
      state: state(),
    });
    const code = { account: { state: 'waiting', code: '7F3K-92QD', error: null }, repos: [] };
    const signing = await pressed(member, theirs, { do: 'login' }, state(code));
    assert.equal(signing.state.account.code, '7F3K-92QD');
    // 다른 사람의 것에는 섞이지 않는다
    assert.equal(ok(await look(owner, mine)).state.account.code, null);
  });

  test('받는 동안 목록은 싣지 않아도 앞의 목록 그대로 보인다', async () => {
    const body = { do: 'get', repo: REPO.name, as: 'shop-web-2' };
    await pressed(owner, mine, body, state({ repos: null, get: GET }));
    mine.link.send('github.state', state({ repos: null, get: { ...GET, percent: 90 } }));
    const view = await until(owner, mine, (v) => v.state?.get?.percent === 90);
    assert.deepEqual(view.state.repos, [REPO]);
  });

  test('폴더 고르기 창 · 허용은 웹에서 누르지 못하고, 빠진 칸은 400', async () => {
    const bad = [{ do: 'folder' }, { do: 'home' }, { do: 'answer', ok: true }, { do: 'get' }, {}];
    for (const body of bad) assert.equal((await press(owner, mine, body)).status, 400);
  });

  test('답이 없는 옛 앱이면 업데이트하라고 알린다', async () => {
    const res = await press(owner, mine, { do: 'look' });
    assert.deepEqual([res.status, res.json().reason], [409, 'old_app']);
    await mine.link.next('github.press');
  });

  test('받는 중에 끊기면 모습을 버린다. 다시 붙어 목록 없이 알리면 처음부터 다시 묻는다', async () => {
    mine.link.close();
    await mine.link.closed();
    const gone = await until(owner, mine, (v) => !v.online);
    assert.equal(gone.state, null);
    const res = await press(owner, mine, { do: 'look' });
    assert.deepEqual([res.status, res.json().reason], [409, 'offline']);
    const app = await TestHub.ready(api, mine.token);
    app.send('github.state', state({ repos: null, get: GET }));
    assert.deepEqual((await app.next('github.press')).data, { do: 'look' });
    assert.equal(ok(await look(owner, mine)).state, null);
    app.send('github.state', state({ get: { ...GET, step: 'done', percent: 100 } }));
    const back = await until(owner, mine, (v) => v.state !== null);
    app.close();
    assert.equal(back.state.get.step, 'done');
  });
});
