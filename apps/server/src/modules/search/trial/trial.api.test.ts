import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { SearchLoopJob } from '../loop/loop.job';

// 견주기 (docs/검색.md 13c): 관리자만. 공간마다 열린 견주기는 하나(409 trial_open).
// 루프가 지금 규칙과 견주어 보고(comparing → piloting · won · lost), 관리자가 시범을 건너뛴 것은 견주기만 거쳐 won.
// won만 반영(adopt)할 수 있고(그 전은 422 not_ready), 반영하면 규칙이 쓰는 규칙이 된다. 버리기(drop)는 끝나지 않은 것만

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let loop: SearchLoopJob;
const tag = `견주기${randomUUID().slice(0, 6)}`;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const open = (over: Json = {}) =>
  api.request('POST', '/api/search/trials', owner, {
    requestId: randomUUID(),
    addRules: [{ kind: 'synonym', term: `${tag}축제`, value: { words: ['페스티벌'] } }],
    retireRuleIds: [],
    why: '축제를 페스티벌로도 찾는다',
    ...over,
  });

const decide = (trial: Json, what: 'adopt' | 'drop') =>
  api.request('POST', `/api/search/trials/${trial.id}/${what}`, owner, { version: trial.version });

/** 다른 시험이 남긴 열린 견주기를 버린다 */
async function dropOpen(): Promise<void> {
  const list = ok(await api.get('/api/search/trials', owner));
  for (const t of list.items as Json[])
    if (['comparing', 'piloting', 'won'].includes(t.status)) ok(await decide(t, 'drop'));
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  loop = api.service(SearchLoopJob);
  await dropOpen();
});

after(async () => {
  await api.close();
});

describe('견주기', () => {
  test('관리자만: 방문자는 막힌다', async () => {
    assert.ok([401, 403].includes((await api.get('/api/search/trials', TestUser.visitor)).status));
    const res = await api.request('POST', '/api/search/trials', TestUser.visitor, {
      requestId: randomUUID(),
      addRules: [],
      retireRuleIds: [],
      why: '방문자',
    });
    assert.ok([401, 403].includes(res.status), res.text);
  });

  test('바꾸는 것이 없거나 규칙 값 모양이 틀리면 422', async () => {
    assert.equal((await open({ addRules: [] })).status, 422);
    const bad = await open({ addRules: [{ kind: 'synonym', term: tag, value: { words: 3 } }] });
    assert.equal(bad.status, 422, bad.text);
  });

  test('시범을 건너뛴 견주기: comparing → (루프) won → 반영하면 규칙이 active', async () => {
    const made = ok(await open({ skipPilot: true }), 201);
    assert.equal(made.status, 'comparing');
    assert.equal(made.createdBy, 'owner');
    const second = await open();
    assert.equal(second.status, 409, second.text);
    assert.equal(second.json().reason, 'trial_open');
    const early = await decide(made, 'adopt');
    assert.equal(early.status, 422, early.text);
    assert.equal(early.json().reason, 'not_ready');

    await loop.run();
    const won = ok(await api.get(`/api/search/trials/${made.id}`, owner));
    assert.equal(won.status, 'won');
    assert.ok(won.compare, '견주기 결과를 남긴다');
    const adopted = ok(await decide(won, 'adopt'));
    assert.equal(adopted.status, 'adopted');
    const rules = ok(await api.get('/api/search/rules?kind=synonym', owner));
    const rule = (rules.items as Json[]).find((r) => r.term === `${tag}축제`);
    assert.equal(rule?.status, 'active');
  });

  test('버리기: 끝나지 않은 것만, 낡은 version은 409', async () => {
    const made = ok(
      await open({
        addRules: [{ kind: 'synonym', term: `${tag}버림`, value: { words: ['행사'] } }],
      }),
      201,
    );
    const dropped = ok(await decide(made, 'drop'));
    assert.equal(dropped.status, 'dropped');
    const again = await decide(made, 'drop');
    assert.equal(again.status, 409, again.text);
  });

  test('같은 requestId는 처음 견주기', async () => {
    const requestId = randomUUID();
    const first = ok(await open({ requestId }), 201);
    const second = ok(await open({ requestId }), 201);
    assert.equal(second.id, first.id);
    ok(await decide(first, 'drop'));
  });
});
