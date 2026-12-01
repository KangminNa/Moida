import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addable,
  ago,
  chipsOf,
  type Line,
  type Person,
  queryOf,
  waitingText,
} from './people-labels.ts';

// 메일 알림 › 사람 탭의 칩 · 문구 (2026-12-01): 받는 것마다 칩 하나, 확인 기다림 · 해지는 모양을 달리

const now = Date.UTC(2026, 11, 1, 12, 0);
function line(over: Partial<Line>): Line {
  return {
    id: 'r1',
    memberId: null,
    type: 'app',
    target: 'app:a1',
    targetName: '여행 일기',
    member: false,
    confirmed: true,
    posts: true,
    news: false,
    notify: false,
    asked: [],
    sentAt: null,
    receiving: true,
    ...over,
  };
}

test('ago: 분 · 시간 · 날', () => {
  assert.equal(ago(new Date(now - 20_000).toISOString(), now), '방금');
  assert.equal(ago(new Date(now - 10 * 60_000).toISOString(), now), '10분 전');
  assert.equal(ago(new Date(now - 3 * 3600_000).toISOString(), now), '3시간 전');
  assert.equal(ago(new Date(now - 2 * 86400_000).toISOString(), now), '2일 전');
});

test('chipsOf: 받는 것마다 · 켜기 확인 · 확인 전 · 받는 것 없음 · 목록 · 가입자', () => {
  assert.deepEqual(chipsOf(line({ asked: ['news'] })), [
    { text: '여행 일기 · 새 글', look: 'on' },
    { text: '여행 일기 · 앱 소식 확인 기다림', look: 'wait' },
  ]);
  assert.deepEqual(chipsOf(line({ confirmed: false })), [
    { text: '여행 일기 · 확인 기다림', look: 'wait' },
  ]);
  assert.deepEqual(chipsOf(line({ posts: false })), [
    { text: '여행 일기 · 받는 것 없음', look: 'off' },
  ]);
  assert.deepEqual(chipsOf(line({ type: 'list', targetName: '운영팀' })), [
    { text: '목록 · 운영팀', look: 'on' },
  ]);
  assert.deepEqual(chipsOf(line({ type: 'account', targetName: null })), [
    { text: '가입자 소식', look: 'on' },
  ]);
});

test('waitingText: 보낸 때가 있으면 얼마 전, 없으면 곧 보냄', () => {
  assert.equal(
    waitingText(line({ sentAt: new Date(now - 5 * 60_000).toISOString() }), now),
    '확인 기다림 · 5분 전 보냄',
  );
  assert.equal(waitingText(line({}), now), '확인 기다림 · 곧 보냄');
});

test('addable: 이미 받는 곳은 빼고, queryOf: 빈 칸은 빼고', () => {
  const p = { lines: [line({})] } as Person;
  const targets = [
    { key: 'app:a1', kind: 'app' as const, id: 'a1', name: '여행 일기' },
    { key: 'list:l1', kind: 'list' as const, id: 'l1', name: '운영팀' },
  ];
  assert.deepEqual(
    addable(p, targets).map((t) => t.key),
    ['list:l1'],
  );
  assert.equal(
    queryOf({ kind: 'member', target: '', state: '', q: ' 하늘 ' }, 2),
    'page=2&kind=member&q=%ED%95%98%EB%8A%98',
  );
});
