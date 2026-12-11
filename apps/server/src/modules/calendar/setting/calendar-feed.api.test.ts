import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 폰 캘린더 구독 주소 (캘린더 C4, 2026-12-11). 보는 사람별: 방문자 · write 기기는 만들기 · 끄기 403,
// 주소를 아는 사람(폰 캘린더, 쿠키 없음)은 ics를 받는다. 다시 만들면 옛 주소 · 끄면 그 주소는 404

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

const DAY = 86_400_000;
let api: ApiClient;
let owner: TestUser;
let writer: Readonly<Record<string, string>>;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function version(): Promise<number> {
  return ok(await api.get('/api/calendar/settings', owner)).version;
}

async function event(body: Json): Promise<Json> {
  return ok(
    await api.request('POST', '/api/calendar/events', owner, {
      requestId: randomUUID(),
      timeZone: 'Asia/Seoul',
      allDay: false,
      ...body,
    }),
    201,
  );
}

/** 접힌 줄을 펴서 (CRLF + 빈칸) 줄마다 */
function unfold(text: string): string[] {
  return text.replace(/\r\n /g, '').split('\r\n');
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'calendar-feed-writer')}` };
});

after(() => api.close());

describe('폰 캘린더 구독 주소 (api/calendar/feed)', () => {
  test('방문자 · write 기기는 만들기 · 끄기 403, 모양이 틀린 주소는 404', async () => {
    assert.equal(
      (await api.request('POST', '/api/calendar/feed', TestUser.visitor, { version: 0 })).status,
      403,
    );
    const asWriter = await api.request(
      'POST',
      '/api/calendar/feed',
      TestUser.visitor,
      { version: 0 },
      writer,
    );
    assert.equal(asWriter.status, 403, asWriter.text);
    const off = await api.request(
      'DELETE',
      '/api/calendar/feed',
      TestUser.visitor,
      { version: 0 },
      writer,
    );
    assert.equal(off.status, 403, off.text);
    assert.equal((await api.get('/api/calendar/feed/nope.ics')).status, 404);
    assert.equal((await api.get(`/api/calendar/feed/moida_cal_${'a'.repeat(43)}.ics`)).status, 404);
  });

  test('주소를 만들면 쿠키 없이 ics를 받고, 다시 만들면 옛 주소 · 끄면 그 주소는 404', async () => {
    const now = Date.now();
    const hour = (ms: number) => new Date(Math.floor(ms / 3_600_000) * 3_600_000);
    await event({
      title: '회의; 주간, 점검',
      note: '비밀 메모',
      startsAt: hour(now + DAY).toISOString(),
      endsAt: hour(now + DAY + 3_600_000).toISOString(),
    });
    const daily = await event({
      title: '매일 운동 '.repeat(8).trim(),
      startsAt: hour(now - DAY).toISOString(),
      endsAt: hour(now - DAY + 1_800_000).toISOString(),
      repeat: { every: 'daily', until: new Date(now + 3 * DAY).toISOString().slice(0, 10) },
    });
    const day = (offset: number) => new Date(now + offset * DAY).toISOString().slice(0, 10);
    await event({
      title: '종일',
      startsAt: new Date(`${day(10)}T00:00:00+09:00`).toISOString(),
      endsAt: new Date(`${day(11)}T00:00:00+09:00`).toISOString(),
      allDay: true,
    });

    const made = ok(
      await api.request('POST', '/api/calendar/feed', owner, { version: await version() }),
      201,
    );
    assert.match(made.path, /^\/api\/calendar\/feed\/moida_cal_[A-Za-z0-9_-]{43}\.ics$/);
    assert.equal(made.settings.feed.on, true);
    assert.equal(
      made.settings.feed.prefix,
      made.path.slice('/api/calendar/feed/'.length, -('.ics'.length + 39)),
    );
    // 설정 읽기에는 원문이 없다
    const read = ok(await api.get('/api/calendar/settings', owner));
    assert.equal(read.feed.on, true);
    assert.ok(!JSON.stringify(read).includes(made.path.slice(20, -4)));

    const res = await api.get(made.path);
    assert.equal(res.status, 200, res.text);
    assert.match(res.header('content-type') ?? '', /^text\/calendar/);
    assert.match(res.header('cache-control') ?? '', /private/);
    const lines = unfold(res.text);
    assert.equal(lines[0], 'BEGIN:VCALENDAR');
    assert.ok(
      res.text.split('\r\n').every((l) => Buffer.byteLength(l) <= 75),
      '75바이트마다 접는다',
    );
    assert.ok(lines.includes('SUMMARY:회의\\; 주간\\, 점검'));
    assert.ok(!res.text.includes('비밀 메모'), '메모는 싣지 않는다');
    // 매일 반복은 차례마다 하나 (어제 ~ 사흘 뒤)
    const dailyIds = lines.filter((l) => l.startsWith(`UID:${daily.id}-`));
    assert.ok(dailyIds.length >= 4 && dailyIds.length <= 5, String(dailyIds.length));
    assert.equal(new Set(dailyIds).size, dailyIds.length);
    assert.ok(lines.includes(`DTSTART;VALUE=DATE:${day(10).replace(/-/g, '')}`));
    assert.ok(lines.includes(`DTEND;VALUE=DATE:${day(11).replace(/-/g, '')}`));

    const again = ok(
      await api.request('POST', '/api/calendar/feed', owner, { version: made.settings.version }),
      201,
    );
    assert.equal((await api.get(made.path)).status, 404);
    assert.equal((await api.get(again.path)).status, 200);
    const stale = await api.request('DELETE', '/api/calendar/feed', owner, {
      version: made.settings.version,
    });
    assert.equal(stale.status, 409, stale.text);
    const closed = ok(
      await api.request('DELETE', '/api/calendar/feed', owner, { version: again.settings.version }),
    );
    assert.deepEqual(closed.feed, { on: false, prefix: null, madeAt: null });
    assert.equal((await api.get(again.path)).status, 404);
  });
});
