import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { SystemActor } from '../base/actor';
import { ErrorMarkService } from './error-mark.service';
import { ErrorSighting } from './error-sighting.policy';

// 오류 모으기 · Moida 고치기 (2026-12-12): 서버가 남긴 오류는 지운 글로 한 줄에 세고, 관리자가 읽고 상태를 정한다.
// 고치기를 켠 프로젝트가 있으면 서버가 Moda의 일(self_fix)을 오류 회차마다 하나 연다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writer: Readonly<Record<string, string>>;
let marks: ErrorMarkService;
const system = new SystemActor();

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

/** 시험마다 다른 글자 표시 (숫자 · 긴 hex가 아니라 지우지 않는다) */
function marker(): string {
  return `m${randomUUID()
    .replace(/[^a-f]/g, '')
    .slice(0, 10)}`;
}

/** 오류 하나를 남기고 관리자 목록의 그 줄 */
async function noted(text: string, tag: string): Promise<Json> {
  await marks.note(
    system,
    ErrorSighting.fromText('event', 'test.probe', 'event_failed', text, null),
  );
  const { items } = ok(await api.get('/api/error-marks?status=all', owner));
  const found = (items as Json[]).find((m) => m.message.includes(tag));
  assert.ok(found, '남긴 오류가 목록에 없다');
  return found;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  marks = api.service(ErrorMarkService);
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'error-mark-writer')}` };
});
after(() => api.close());

describe('오류 모으기 (/api/error-marks)', () => {
  test('방문자와 write 기기는 보지도 정하지도 못한다', async () => {
    for (const headers of [{}, writer]) {
      const list = await api.request(
        'GET',
        '/api/error-marks',
        TestUser.visitor,
        undefined,
        headers,
      );
      assert.ok([401, 403].includes(list.status), list.text);
      const settle = await api.request(
        'POST',
        `/api/error-marks/${randomUUID()}/settle`,
        TestUser.visitor,
        { state: 'ignored', note: '막힘' },
        headers,
      );
      assert.ok([401, 403].includes(settle.status), settle.text);
    }
  });

  test('글의 비밀값 · 메일 · id · 주소는 지우고, 같은 오류는 한 줄에 센다', async () => {
    const id = randomUUID();
    const tag = marker();
    const text = `${tag} ${id} me@example.com https://host.example/a/b?token=abc sk-ant-api03-${'x'.repeat(40)}`;
    await marks.note(
      system,
      ErrorSighting.fromText('event', 'test.probe', 'event_failed', text, null),
    );
    const mark = await noted(text, tag);
    assert.equal(mark.count, 2);
    assert.ok(!mark.message.includes(id), mark.message);
    assert.ok(!mark.message.includes('me@example.com'), mark.message);
    assert.ok(!mark.message.includes('/a/b'), mark.message);
    assert.ok(!mark.message.includes('x'.repeat(40)), mark.message);
    assert.equal(mark.status, 'open');
    // 하나를 읽으면 스택까지
    const one = ok(await api.get(`/api/error-marks?id=${mark.id}`, owner));
    assert.equal(one.items[0].id, mark.id);
    assert.ok('stack' in one.items[0]);
  });

  test('상태: 고치는 중 · 우리 탓 아님은 메모가 꼭 있고, 고친 뒤 다시 나면 회차가 올라 다시 열린다', async () => {
    const tag = marker();
    const mark = await noted(`상태 ${tag}`, tag);
    const path = `/api/error-marks/${mark.id}/settle`;
    const bare = await api.request('POST', path, owner, { state: 'fixing' });
    assert.equal(bare.status, 422, bare.text);
    const fixing = ok(await api.request('POST', path, owner, { state: 'fixing', note: 'PR #1' }));
    assert.deepEqual([fixing.status, fixing.settledBy, fixing.note], ['fixing', 'owner', 'PR #1']);
    const fixed = ok(await api.request('POST', path, owner, { state: 'fixed' }));
    assert.equal(fixed.status, 'fixed');
    // 고친 것에서 고치는 중으로 바로 가지 못한다
    const jump = await api.request('POST', path, owner, { state: 'fixing', note: '다시' });
    assert.equal(jump.status, 422, jump.text);
    const again = await noted(`상태 ${tag}`, tag);
    assert.deepEqual([again.id, again.status, again.round], [mark.id, 'open', 2]);
  });

  test('배포 뒤 하루 조용한 고치는 중의 오류는 고친 것으로 닫는다', async () => {
    const tag = marker();
    const mark = await noted(`조용 ${tag}`, tag);
    ok(
      await api.request('POST', `/api/error-marks/${mark.id}/settle`, owner, {
        state: 'fixing',
        note: 'PR #2',
      }),
    );
    // 프로세스가 막 떴으면 아무것도 닫지 않는다
    const now = new Date();
    assert.equal(await marks.quiet(system, now, new Date(now.getTime() - 1000), 86_400_000), 0);
    // 하루 넘게 돌았고 그 사이 나지 않았으면 닫는다
    const later = new Date(now.getTime() + 2 * 86_400_000);
    assert.ok((await marks.quiet(system, later, new Date(now.getTime() + 1000), 86_400_000)) >= 1);
    const { items } = ok(await api.get(`/api/error-marks?id=${mark.id}`, owner));
    assert.deepEqual([items[0].status, items[0].settledBy], ['fixed', 'system']);
  });
});
