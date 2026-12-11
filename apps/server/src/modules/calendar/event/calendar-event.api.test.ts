import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, SystemActor } from '../../platform';
import { CalendarNoticeService } from '../notice/calendar-notice.service';

// 캘린더 C1 (2026-12-11): 일정 · 반복 · 판 · 설정 · 미리 알림 · 아침 알림. 보는 사람별: 방문자 · write 기기 · 주인

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writer: Readonly<Record<string, string>>;
let db: Database;
const system = new SystemActor();

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

/** 서울 시각 (2031년 1월, 다른 시험과 겹치지 않는 때) */
const seoul = (day: number, hour: number, minute = 0) =>
  new Date(Date.UTC(2031, 0, day, hour - 9, minute)).toISOString();

const create = (body: Json) =>
  api.request('POST', '/api/calendar/events', owner, {
    requestId: randomUUID(),
    timeZone: 'Asia/Seoul',
    allDay: false,
    ...body,
  });

async function range(from: string, to: string): Promise<Json> {
  return ok(await api.get(`/api/calendar?from=${from}&to=${to}`, owner));
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'calendar-writer')}` };
  db = api.service(Database);
});

after(() => api.close());

/** 콘솔 알림 가운데 한 종류 (최근 30개) */
async function noticesOf(kind: string): Promise<{ title: string; body: string }[]> {
  const { notifications } = ok(await api.get('/api/notifications', owner)) as unknown as {
    notifications: { kind: string; title: string; body: string }[];
  };
  return notifications.filter((n) => n.kind === kind);
}

describe('캘린더 (api/calendar)', () => {
  test('방문자 · write 기기는 403 (관리자만)', async () => {
    const from = seoul(1, 0);
    const to = seoul(2, 0);
    assert.equal((await api.get(`/api/calendar?from=${from}&to=${to}`)).status, 403);
    const asWriter = await api.request(
      'GET',
      `/api/calendar?from=${from}&to=${to}`,
      TestUser.visitor,
      undefined,
      writer,
    );
    assert.equal(asWriter.status, 403);
    const post = await api.request(
      'POST',
      '/api/calendar/events',
      TestUser.visitor,
      {
        requestId: randomUUID(),
        title: 'x',
        startsAt: from,
        endsAt: to,
        allDay: false,
        timeZone: 'UTC',
      },
      writer,
    );
    assert.equal(post.status, 403);
  });

  test('매주 반복을 펼치고, 같은 requestId는 처음 것 · 다른 내용이면 409', async () => {
    const requestId = randomUUID();
    const body = {
      requestId,
      title: '주간 회의',
      startsAt: seoul(6, 10),
      endsAt: seoul(6, 11),
      timeZone: 'Asia/Seoul',
      allDay: false,
      repeat: { every: 'weekly', weekdays: [1, 3] },
      remindMinutes: [30, 10],
    };
    const made = ok(await api.request('POST', '/api/calendar/events', owner, body), 201);
    assert.equal(made.madeBy, 'owner');
    assert.deepEqual(made.remindMinutes, [10, 30]);
    assert.deepEqual(made.repeat.weekdays, [1, 3]);
    const again = ok(await api.request('POST', '/api/calendar/events', owner, body), 201);
    assert.equal(again.id, made.id);
    const other = await api.request('POST', '/api/calendar/events', owner, {
      ...body,
      title: '다른 회의',
    });
    assert.equal(other.status, 409, other.text);

    // 2031-01-06은 월요일: 6(월) · 8(수) · 13(월) · 15(수)
    const got = await range(seoul(6, 0), seoul(16, 0));
    const mine = got.events.filter((e: Json) => e.id === made.id);
    assert.deepEqual(
      mine.map((e: Json) => e.startsAt),
      [seoul(6, 10), seoul(8, 10), seoul(13, 10), seoul(15, 10)],
    );
    assert.equal(mine[1].endsAt, seoul(8, 11));
    assert.ok(Array.isArray(got.feeds));
  });

  test('규칙: 끝이 앞이면 · 하루 종일이 0시가 아니면 · 기간이 62일을 넘으면 422, 미리 알림 넷은 400', async () => {
    const backwards = await create({
      title: '거꾸로',
      startsAt: seoul(3, 10),
      endsAt: seoul(3, 9),
    });
    assert.equal(backwards.status, 422, backwards.text);
    const allDay = await create({
      title: '종일',
      allDay: true,
      startsAt: seoul(3, 9),
      endsAt: seoul(4, 0),
    });
    assert.equal(allDay.status, 422, allDay.text);
    const fine = await create({
      title: '종일',
      allDay: true,
      startsAt: seoul(3, 0),
      endsAt: seoul(4, 0),
    });
    assert.equal(fine.status, 201, fine.text);
    const many = await create({
      title: '많이',
      startsAt: seoul(3, 10),
      endsAt: seoul(3, 11),
      remindMinutes: [1, 2, 3, 4],
    });
    assert.equal(many.status, 400, many.text);
    const zone = await create({
      title: '시간대',
      startsAt: seoul(3, 10),
      endsAt: seoul(3, 11),
      timeZone: 'Mars/Base',
    });
    assert.equal(zone.status, 422, zone.text);
    const wide = await api.get(
      `/api/calendar?from=${seoul(1, 0)}&to=${seoul(1, 0).replace('2031-01', '2031-04')}`,
      owner,
    );
    assert.equal(wide.status, 422, wide.text);
  });

  test('고치기 · 지우기는 판을 쌓고, 낡은 version은 409, 지운 일정은 보이지 않는다', async () => {
    const made = ok(
      await create({ title: '치과', startsAt: seoul(20, 15), endsAt: seoul(20, 16) }),
      201,
    );
    const edited = ok(
      await api.request('PATCH', `/api/calendar/events/${made.id}`, owner, {
        version: made.version,
        title: '치과 (변경)',
      }),
    );
    assert.equal(edited.title, '치과 (변경)');
    assert.equal(edited.revision, 2);
    const stale = await api.request('PATCH', `/api/calendar/events/${made.id}`, owner, {
      version: made.version,
      title: '늦은 고치기',
    });
    assert.equal(stale.status, 409, stale.text);
    ok(
      await api.request('DELETE', `/api/calendar/events/${made.id}`, owner, {
        version: edited.version,
      }),
    );
    const got = await range(seoul(20, 0), seoul(21, 0));
    assert.equal(
      got.events.some((e: Json) => e.id === made.id),
      false,
    );
    const revisions = await db.sql<{ revision: number; deleted: boolean }[]>`
      SELECT revision, deleted FROM calendar.event_revisions WHERE event_id = ${made.id} ORDER BY revision`;
    assert.deepEqual(
      revisions.map((r) => [r.revision, r.deleted]),
      [
        [1, false],
        [2, false],
        [3, true],
      ],
    );
  });

  test('미리 알림은 차례마다 한 번, 아침 알림은 하루 한 번 (AI 없음)', async () => {
    const notices = api.service(CalendarNoticeService);
    const setting = ok(await api.get('/api/calendar/settings', owner));
    ok(
      await api.request('PUT', '/api/calendar/settings', owner, {
        version: setting.version,
        todayAt: '07:30',
      }),
    );
    ok(
      await create({
        title: '보고서 마감',
        startsAt: seoul(25, 14),
        endsAt: seoul(25, 15),
        remindMinutes: [60],
      }),
      201,
    );
    const at = new Date(Date.UTC(2031, 0, 25, 13 - 9, 0, 30));
    assert.ok((await notices.remind(system, at)) >= 1);
    assert.equal(await notices.remind(system, at), 0);
    const reminders = (await noticesOf('calendar.reminder')).filter(
      (n) => n.title === '보고서 마감',
    );
    assert.equal(reminders.length, 1);
    assert.equal(reminders[0]?.body, '1시간 뒤 · 14:00');
    // 늦게 깨어나면 10분이 지난 미리 알림은 보내지 않는다
    ok(
      await create({
        title: '늦은 것',
        startsAt: seoul(26, 14),
        endsAt: seoul(26, 15),
        remindMinutes: [60],
      }),
      201,
    );
    await notices.remind(system, new Date(Date.UTC(2031, 0, 26, 13 - 9, 20)));
    assert.equal(
      (await noticesOf('calendar.reminder')).filter((n) => n.title === '늦은 것').length,
      0,
    );

    // 아침 알림: 설정 07:30 → 25일 07:40에 한 번
    const morning = new Date(Date.UTC(2031, 0, 25, 7 - 9, 40));
    await notices.today(system, morning);
    await notices.today(system, morning);
    const today = (await noticesOf('calendar.today')).filter(
      (n) => n.title === '오늘 일정 (2031-01-25)',
    );
    assert.equal(today.length, 1);
    assert.match(String(today[0]?.body), /14:00 보고서 마감/);
  });
});
