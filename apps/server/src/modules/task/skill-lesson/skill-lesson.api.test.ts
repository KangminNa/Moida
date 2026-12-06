import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// /api/lessons (Moida 2 S4c): 보는 사람별 결과 (방문자 · write 기기 · 주인),
// 관리자가 쓴 교훈은 바로 쓰는 줄(<스킬>/L<번호>)이 되고, 내리고 되살린다.

type Json = Record<string, unknown>;

let api: ApiClient;
let owner: TestUser;
/** write 권한을 준 기기의 Bearer 머리글. 교훈 관리는 이 기기에게도 막혀야 한다 */
let writer: Readonly<Record<string, string>>;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'lesson-writer')}` };
});
after(() => api.close());

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

describe('누가 쓸 수 있나', () => {
  test('방문자와 write 기기는 교훈을 보지도 쓰지도 못한다', async () => {
    assert.equal((await api.get('/api/lessons')).status, 403);
    const asWriter = await api.request('GET', '/api/lessons', TestUser.visitor, undefined, writer);
    assert.equal(asWriter.status, 403);
    const put = await api.request(
      'POST',
      '/api/lessons',
      TestUser.visitor,
      { skill: 'moida-room-review', body: '제목은 짧게' },
      writer,
    );
    assert.equal(put.status, 403);
  });
});

describe('주인', () => {
  test('쓴 교훈은 바로 쓰는 줄이 되고, 내리고 되살린다', async () => {
    const made = ok(
      await api.request('POST', '/api/lessons', owner, {
        skill: 'moida-room-review',
        body: '첫 문단에 결론을 둔다',
      }),
      201,
    );
    assert.equal(made.status, 'active');
    assert.equal(made.byOwner, true);
    assert.match(String(made.name), /^moida-room-review\/L\d+$/);

    const listed = ok(await api.get('/api/lessons?skill=moida-room-review', owner));
    const lessons = listed.lessons as Json[];
    assert.ok(lessons.some((l) => l.id === made.id));

    const retired = ok(
      await api.request('PATCH', `/api/lessons/${made.id}`, owner, {
        status: 'retired',
        version: made.version,
      }),
    );
    assert.equal(retired.status, 'retired');

    const stale = await api.request('PATCH', `/api/lessons/${made.id}`, owner, {
      status: 'active',
      version: made.version,
    });
    assert.equal(stale.status, 409, '옛 version은 막힌다');

    const back = ok(
      await api.request('PATCH', `/api/lessons/${made.id}`, owner, {
        status: 'active',
        version: retired.version,
      }),
    );
    assert.equal(back.status, 'active');
  });

  test('없는 스킬에는 쓰지 못한다', async () => {
    const res = await api.request('POST', '/api/lessons', owner, {
      skill: 'no-such-skill',
      body: '아무 말',
    });
    assert.ok(res.status >= 400 && res.status < 500, res.text);
  });
});
