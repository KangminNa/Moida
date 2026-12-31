import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { NotificationSeverity } from '../platform.tables';
import { NoticePolicy, type PendingNotice } from './notice.policy';
import { NoticeKind } from './notice-kind';
import { NoticeSettings } from './notice-settings';

// 알림을 언제 푸시로 보낼지 (DB 없이): 경로 · 등급 · 하루 지남 · 조용한 시간 · 묶음 시각.

const SEOUL = 'Asia/Seoul';
const KINDS = [
  new NoticeKind('approval', '결재 요청', NoticeKind.IMMEDIATE),
  new NoticeKind('session', '세션 들어옴', NoticeKind.DIGEST),
  new NoticeKind('skip', '스케줄 한도', NoticeKind.LOG),
  new NoticeKind('answer', '대화의 답', NoticeKind.IMMEDIATE),
  new NoticeKind('login', '새 곳에서 로그인', NoticeKind.IMMEDIATE).everywhere(),
];
const at = (iso: string) => new Date(iso);
let seq = 0;
const notice = (
  kind: string,
  severity: NotificationSeverity,
  created: string,
  title = kind,
): PendingNotice => ({
  id: `n${++seq}`,
  kind,
  severity,
  title,
  body: null,
  link: `/admin/${kind}`,
  created_at: at(created),
  read_at: null,
  desk_sent_at: null,
});

function settings(more: Record<string, unknown> = {}): NoticeSettings {
  const s = NoticeSettings.absent('space');
  s.configure(
    {
      digest: 'hourly',
      digest_minute: 540,
      quiet_start: null,
      quiet_end: null,
      time_zone: SEOUL,
      routes: {},
      ...more,
    },
    KINDS.map((k) => k.kind),
    at('2026-11-11T00:00:00Z'),
  );
  return s;
}

const policy = new NoticePolicy();
const NONE = { slot: false, away: false };
const SLOT = { slot: true, away: false };

describe('NoticePolicy', () => {
  test('즉시는 바로 하나씩, 기록만과 경로가 푸시가 아닌 것은 보내지 않고 다룬 것으로', () => {
    const now = at('2026-11-11T03:10:00Z'); // 12:10 KST
    const a = notice('approval', 'immediate', '2026-11-11T03:09:00Z', '결재를 기다려요');
    const s = notice('skip', 'log', '2026-11-11T03:09:00Z');
    const plan = policy.decide([a, s], settings(), KINDS, now);
    assert.deepEqual(
      plan.desk.map((m) => [m.title, m.link]),
      [['결재를 기다려요', '/admin/approval']],
    );
    assert.deepEqual([...plan.handled].sort(), [a.id, s.id].sort());
    const center = policy.decide([a], settings({ routes: { approval: 'center' } }), KINDS, now);
    assert.deepEqual([center.desk.length, center.handled], [0, [a.id]]);
  });

  test('하루 지난 알림은 보내지 않는다. 즉시가 셋을 넘으면 하나로 묶는다', () => {
    const now = at('2026-11-11T03:10:00Z');
    const old = notice('approval', 'immediate', '2026-11-10T03:00:00Z');
    assert.deepEqual(policy.decide([old], settings(), KINDS, now).desk, []);
    const many = [1, 2, 3, 4].map((i) =>
      notice('approval', 'immediate', '2026-11-11T03:00:00Z', `결재 ${i}`),
    );
    const plan = policy.decide(many, settings(), KINDS, now);
    assert.equal(plan.desk.length, 1);
    assert.equal(plan.desk[0]?.title, '알림 4개');
    assert.match(String(plan.desk[0]?.body), /결재 1 · 결재 2/);
    assert.equal(plan.handled.length, 4);
  });

  test('묶음: 한 시간마다면 가장 오래된 것 뒤로 정각이 지났을 때 하나로', () => {
    const d1 = notice('session', 'digest', '2026-11-11T03:05:00Z', '세션 1'); // 12:05 KST
    const d2 = notice('session', 'digest', '2026-11-11T03:20:00Z', '세션 2');
    const early = policy.decide([d1, d2], settings(), KINDS, at('2026-11-11T03:40:00Z'));
    assert.deepEqual([early.desk.length, early.handled.length], [0, 0], '13:00 전에는 기다린다');
    const due = policy.decide([d1, d2], settings(), KINDS, at('2026-11-11T04:00:30Z'));
    assert.deepEqual(
      due.desk.map((m) => m.title),
      ['알림 2개'],
    );
    assert.equal(due.handled.length, 2);
  });

  test('묶음: 하루 한 번이면 정한 시각(서울 09:00)이 지났을 때', () => {
    const daily = settings({ digest: 'daily', digest_minute: 540 });
    const d = notice('session', 'digest', '2026-11-11T01:00:00Z', '세션'); // 10:00 KST
    assert.equal(
      policy.decide([d], daily, KINDS, at('2026-11-11T14:00:00Z')).desk.length,
      0,
      '같은 날 23:00',
    );
    const next = policy.decide([d], daily, KINDS, at('2026-11-12T00:01:00Z')); // 다음 날 09:01
    assert.deepEqual(
      next.desk.map((m) => m.title),
      ['세션'],
      '하나면 그 알림 그대로',
    );
  });

  test('조용한 시간(자정을 넘어도)에는 미루고, 끝나면 보낸다. 보내지 않을 것은 그때도 다룬다', () => {
    const quiet = settings({ quiet_start: 23 * 60, quiet_end: 7 * 60 });
    const a = notice('approval', 'immediate', '2026-11-11T15:00:00Z'); // 00:00 KST
    const s = notice('skip', 'log', '2026-11-11T15:00:00Z');
    const night = policy.decide([a, s], quiet, KINDS, at('2026-11-11T17:00:00Z')); // 02:00 KST
    assert.deepEqual([night.desk.length, night.handled], [0, [s.id]]);
    assert.equal(policy.quiet(quiet, at('2026-11-11T14:30:00Z')), true, '23:30');
    assert.equal(policy.quiet(quiet, at('2026-11-11T22:00:00Z')), false, '07:00 정각은 끝');
    const morning = policy.decide([a], quiet, KINDS, at('2026-11-11T22:05:00Z'));
    assert.equal(morning.desk.length, 1);
  });

  test('남은 알림을 다시 볼 때: 없으면 null, 조용한 시간이면 끝나는 때, 아니면 다음 묶음 시각', () => {
    const now = at('2026-11-11T03:10:30Z'); // 12:10:30 KST
    assert.equal(policy.nextAt(NONE, settings(), now), null, '남은 것이 없으면 깨지 않는다');
    assert.deepEqual(policy.nextAt(SLOT, settings(), now), at('2026-11-11T04:00:00Z'), '매시 정각');
    assert.deepEqual(
      policy.nextAt(SLOT, settings({ digest: 'daily', digest_minute: 540 }), now),
      at('2026-11-12T00:00:00Z'),
      '하루 한 번: 다음 날 09:00 KST',
    );
    assert.deepEqual(
      policy.nextAt(SLOT, settings({ digest: 'daily', digest_minute: 750 }), now),
      at('2026-11-11T03:30:00Z'),
      '오늘 12:30 KST가 아직 안 왔다',
    );
    const quiet = settings({ quiet_start: 22 * 60, quiet_end: 7 * 60 });
    const night = at('2026-11-11T14:00:00Z'); // 23:00 KST
    assert.deepEqual(policy.nextAt(SLOT, quiet, night), at('2026-11-11T22:00:00Z'), '07:00 KST');
  });

  test('서머타임이 있는 시간대에서도 그 시각(현지)에 깬다', () => {
    const ny = settings({ digest: 'daily', digest_minute: 9 * 60, time_zone: 'America/New_York' });
    // 2026-11-01 02:00에 서머타임이 끝난다: 10-31 09:00 EDT(13:00Z) 뒤의 다음 09:00은 11-01 09:00 EST(14:00Z)
    assert.deepEqual(
      policy.nextAt(SLOT, ny, at('2026-10-31T13:30:00Z')),
      at('2026-11-01T14:00:00Z'),
    );
    // 2026-03-08 02:00에 서머타임이 시작한다: 03-07 09:00 EST(14:00Z) 뒤의 다음 09:00은 03-08 09:00 EDT(13:00Z)
    assert.deepEqual(
      policy.nextAt(SLOT, ny, at('2026-03-07T14:30:00Z')),
      at('2026-03-08T13:00:00Z'),
    );
  });

  test('휴대폰은 컴퓨터를 쓰는 동안 미룬다: 컴퓨터에만 보내고 남겨 두었다가, 비운 때가 되면 보낸다', () => {
    const now = at('2026-11-11T03:10:00Z');
    const a = notice('answer', 'immediate', '2026-11-11T03:09:00Z', '답이 왔어요');
    const using = policy.decide([a], settings(), KINDS, now, null);
    assert.deepEqual(
      [using.desk.length, using.phone.length, using.handled, using.desked, using.waits],
      [1, 0, [], [a.id], { slot: false, away: true }],
    );
    assert.equal(
      policy.nextAt(using.waits, settings(), now, null),
      null,
      '내려놓으면 허브가 깨운다',
    );

    const held = { ...a, desk_sent_at: now };
    const soon = at('2026-11-11T03:12:00Z');
    const early = policy.decide([held], settings(), KINDS, now, soon);
    assert.deepEqual([early.desk.length, early.phone.length, early.moved], [0, 0, false]);
    assert.deepEqual(policy.nextAt(early.waits, settings(), now, soon), soon);
    assert.deepEqual(
      policy.nextAt({ slot: true, away: true }, settings(), now, soon),
      soon,
      '묶음 시각보다 이르면 그때',
    );
    const gone = policy.decide([held], settings(), KINDS, soon, soon);
    assert.deepEqual(
      [gone.desk.length, gone.phone.map((m) => m.title), gone.handled],
      [0, ['답이 왔어요'], [a.id]],
      '컴퓨터에는 다시 보내지 않는다',
    );
  });

  test('미루는 사이 읽은 알림은 어디로도 보내지 않는다. 로그인 알림은 쓰는 중이어도 휴대폰까지', () => {
    const now = at('2026-11-11T03:10:00Z');
    const read = {
      ...notice('answer', 'immediate', '2026-11-11T03:00:00Z'),
      desk_sent_at: now,
      read_at: now,
    };
    const login = notice('login', 'immediate', '2026-11-11T03:09:00Z');
    const plan = policy.decide([read, login], settings(), KINDS, now, null);
    assert.deepEqual(
      [plan.desk.length, plan.phone.length, plan.handled, plan.waits.away],
      [1, 1, [read.id, login.id], false],
    );
  });

  test('묶음도 컴퓨터에 보낸 뒤 휴대폰만 남으면 묶음 시각을 다시 기다리지 않는다', () => {
    const d1 = notice('session', 'digest', '2026-11-11T03:05:00Z');
    const due = at('2026-11-11T04:00:30Z');
    const desk = policy.decide([d1], settings(), KINDS, due, null);
    assert.deepEqual([desk.desk.length, desk.desked], [1, [d1.id]]);
    const later = at('2026-11-11T04:20:00Z');
    const fresh = notice('session', 'digest', '2026-11-11T04:10:00Z');
    const plan = policy.decide([{ ...d1, desk_sent_at: due }, fresh], settings(), KINDS, later);
    assert.deepEqual(
      [plan.desk.length, plan.phone.length, plan.handled, plan.waits],
      [0, 1, [d1.id], { slot: true, away: false }],
      '새로 온 묶음은 다음 정각에',
    );
  });

  test('조용한 시간에는 휴대폰만 남은 것도 끝나는 때까지 미룬다', () => {
    const quiet = settings({ quiet_start: 22 * 60, quiet_end: 7 * 60 });
    const night = at('2026-11-11T14:00:00Z');
    const held = { ...notice('answer', 'immediate', '2026-11-11T12:50:00Z'), desk_sent_at: night };
    const plan = policy.decide([held], quiet, KINDS, night, night);
    assert.deepEqual([plan.phone.length, plan.waits], [0, SLOT]);
    assert.deepEqual(policy.nextAt(plan.waits, quiet, night, night), at('2026-11-11T22:00:00Z'));
  });
});
