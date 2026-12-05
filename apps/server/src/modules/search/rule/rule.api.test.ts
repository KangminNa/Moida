import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 규칙 · 가중치 판 (docs/검색.md 13.3): 관리자만. 규칙은 바로 active, 쓰는 규칙은 종류 · 낱말마다 하나(409),
// 종류마다 값 모양이 다르면 422. 가중치는 판을 쌓고(추가만) 빠진 칸은 기본 판의 값

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writerDevice: Record<string, string>;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const rule = (kind: string, term: string, value: Json, requestId = randomUUID()) =>
  api.request('POST', '/api/search/rules', owner, { requestId, kind, term, value });

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writerDevice = { authorization: `Bearer ${await api.writeDevice(owner, 'search-rule-writer')}` };
});

after(async () => {
  await api.close();
});

describe('검색 규칙 · 가중치', () => {
  test('관리자만: 방문자 · write 기기는 막힌다', async () => {
    assert.ok([401, 403].includes((await api.get('/api/search/rules', TestUser.visitor)).status));
    const device = await api.request(
      'POST',
      '/api/search/weights',
      TestUser.visitor,
      { requestId: randomUUID(), values: { title: 5 } },
      writerDevice,
    );
    assert.equal(device.status, 403);
  });

  test('규칙은 바로 active, 낱말은 소문자 · 빈칸 하나로. 같은 requestId는 처음 규칙', async () => {
    const requestId = randomUUID();
    const term = `페스티벌${randomUUID().slice(0, 4)}`;
    const made = ok(
      await rule('synonym', `  ${term}  `, { words: ['축제', ' 행사 '] }, requestId),
      201,
    );
    assert.equal(made.status, 'active');
    assert.equal(made.term, term);
    assert.deepEqual(made.value, { words: ['축제', '행사'] });
    const again = ok(await rule('synonym', term, { words: ['다른'] }, requestId), 201);
    assert.equal(again.id, made.id);
    const list = ok(await api.get('/api/search/rules?kind=synonym', owner));
    assert.ok((list.items as Json[]).some((r) => r.id === made.id));
  });

  test('쓰는 규칙은 종류 · 낱말마다 하나 (409), 내리면 같은 낱말을 다시 쓸 수 있다', async () => {
    const term = `홍대${randomUUID().slice(0, 4)}`;
    const first = ok(await rule('region', term, { code: '11440' }), 201);
    const dup = await rule('region', term, { code: '11440' });
    assert.equal(dup.status, 409, dup.text);
    const retired = ok(
      await api.request('PATCH', `/api/search/rules/${first.id}`, owner, {
        status: 'retired',
        version: first.version,
      }),
    );
    assert.equal(retired.status, 'retired');
    ok(await rule('region', term, { code: '11440' }), 201);
    const stale = await api.request('PATCH', `/api/search/rules/${first.id}`, owner, {
      status: 'active',
      version: first.version,
    });
    assert.equal(stale.status, 409, stale.text);
  });

  test('종류마다 값 모양: 틀리면 422', async () => {
    for (const [kind, value] of [
      ['region', { code: '서울' }],
      ['when', { span: 'someday' }],
      ['synonym', { words: [] }],
      ['stop', { extra: 1 }],
      ['relate', { categories: 'not-a-list' }],
      ['unknown', {}],
    ] as const) {
      const res = await rule(kind, `낱말${randomUUID().slice(0, 4)}`, value);
      assert.equal(res.status, 422, `${kind} → ${res.text}`);
    }
  });

  test('가중치는 판을 쌓고 빠진 칸은 기본 판의 값. 모르는 칸 · 범위 밖은 422', async () => {
    const before = ok(await api.get('/api/search/weights', owner));
    const made = ok(
      await api.request('POST', '/api/search/weights', owner, {
        requestId: randomUUID(),
        values: { title: 5 },
      }),
      201,
    );
    assert.equal(made.seq, before.current.seq + 1);
    const now = ok(await api.get('/api/search/weights', owner));
    assert.equal(now.current.seq, made.seq);
    assert.equal(now.current.values.title, 5);
    assert.equal(now.current.values.line, 2);
    for (const values of [{ tier: 1 }, { title: -1 }, { half_life_days: 0 }, {}]) {
      const res = await api.request('POST', '/api/search/weights', owner, {
        requestId: randomUUID(),
        values,
      });
      assert.equal(res.status, 422, `${JSON.stringify(values)} → ${res.text}`);
    }
  });
});
