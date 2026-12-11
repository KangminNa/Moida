import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 캘린더 설정 (캘린더 C1, 2026-12-11): 아침 알림 시각 · 미리 알림 기본값 · 시간대. 보는 사람별: 방문자 · write 기기 · 주인

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writer: Readonly<Record<string, string>>;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'calendar-setting-writer')}` };
});

after(() => api.close());

describe('캘린더 설정 (api/calendar/settings)', () => {
  test('방문자 · write 기기는 403 (관리자만)', async () => {
    assert.equal((await api.get('/api/calendar/settings')).status, 403);
    const asWriter = await api.request(
      'PUT',
      '/api/calendar/settings',
      TestUser.visitor,
      { version: 0, todayAt: '09:00' },
      writer,
    );
    assert.equal(asWriter.status, 403, asWriter.text);
  });

  test('없으면 기본값(08:00 · 10분 · version 0), 저장하면 version이 오르고, 낡은 version은 409', async () => {
    const first = ok(await api.get('/api/calendar/settings', owner));
    if (first.version === 0) {
      assert.equal(first.todayAt, '08:00');
      assert.deepEqual(first.defaultRemind, [10]);
      assert.equal(first.timeZone, 'Asia/Seoul');
    }
    const saved = ok(
      await api.request('PUT', '/api/calendar/settings', owner, {
        version: first.version,
        todayAt: '07:30',
        defaultRemind: [15],
        timeZone: 'Asia/Seoul',
      }),
    );
    assert.equal(saved.todayAt, '07:30');
    assert.equal(saved.version, first.version + 1);
    const stale = await api.request('PUT', '/api/calendar/settings', owner, {
      version: first.version,
      todayAt: null,
    });
    assert.equal(stale.status, 409, stale.text);
    const bad = await api.request('PUT', '/api/calendar/settings', owner, {
      version: saved.version,
      todayAt: '7시',
    });
    assert.equal(bad.status, 400, bad.text);
    const badZone = await api.request('PUT', '/api/calendar/settings', owner, {
      version: saved.version,
      timeZone: 'Mars/Base',
    });
    assert.equal(badZone.status, 422, badZone.text);

    // 새 일정의 미리 알림 기본값이 된다
    const made = ok(
      await api.request('POST', '/api/calendar/events', owner, {
        requestId: randomUUID(),
        title: '기본 알림',
        startsAt: '2031-02-03T00:00:00.000Z',
        endsAt: '2031-02-03T01:00:00.000Z',
        allDay: false,
        timeZone: 'Asia/Seoul',
      }),
      201,
    );
    assert.deepEqual(made.remindMinutes, [15]);
  });
});
