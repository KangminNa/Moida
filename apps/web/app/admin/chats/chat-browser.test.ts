import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  browseLine,
  cursorOf,
  elapsedOf,
  jobOf,
  known,
  type LiveJob,
  minutesLeft,
  phaseOf,
  shownOf,
  stepLabel,
  type TeamTask,
  THINKING_MS,
} from './chat-browser.ts';

// 대화 옆 칸 브라우저 화면 (2026-11-30): 이 대화의 일의 탭만, 탭의 주인 (2026-12-03) · 끝남

const job = (taskId: string, more: Partial<LiveJob> = {}): LiveJob => ({
  taskId,
  tabId: `tab-${taskId}`,
  url: 'https://a.com/',
  done: false,
  help: false,
  canHold: false,
  owner: 'task',
  holdUntil: null,
  step: null,
  startedAt: new Date(0).toISOString(),
  ...more,
});
const task = (taskId: string, status: string, kind = 'browse') =>
  ({ taskId, kind, status, version: 1 }) as TeamTask;

test('대화의 작업이 시작한 사이트 일만 고른다 (다른 대화의 일은 보이지 않는다)', () => {
  const jobs = [job('mine'), job('other')];
  assert.equal(jobOf(jobs, new Set(['mine']))?.tabId, 'tab-mine');
  assert.equal(
    jobOf(jobs, new Set(['nothing'])),
    null,
    '이 대화의 일이 없으면 옆 칸을 열지 않는다',
  );
});

test('도는 일을 끝난 일보다 먼저, 같으면 나중에 알려진 것', () => {
  const ids = new Set(['a', 'b', 'c']);
  assert.equal(jobOf([job('a'), job('b', { done: true })], ids)?.taskId, 'a');
  assert.equal(jobOf([job('a'), job('c')], ids)?.taskId, 'c');
  assert.equal(jobOf([job('b', { done: true })], ids)?.taskId, 'b', '끝난 일은 마지막 화면');
});

test('탭의 주인: 일이면 live, 관리자면 held, 끝나면 done', () => {
  const now = Date.parse('2026-12-03T10:00:00Z');
  assert.equal(phaseOf(job('a'), now), 'live');
  assert.equal(phaseOf(job('a', { owner: 'me' }), now), 'held');
  assert.equal(phaseOf(job('a', { done: true }), now), 'done');
});

test('대화의 도는 작업에서 빠진 작업도 기억한다 (끝난 일의 마지막 화면)', () => {
  const first = known(new Set(), ['a']);
  const second = known(first, ['b']);
  assert.deepEqual([...second], ['a', 'b']);
});

test('맡기자마자 연다: 러너를 기다림 → 탭을 여는 중 → 일하는 화면 (2026-12-01)', () => {
  const now = Date.parse('2026-12-01T10:00:00Z');
  const ids = new Set(['b', 'lead']);
  const team = [task('lead', 'waiting', 'general'), task('b', 'queued')];
  assert.deepEqual(shownOf([], ids, team, null, now), { taskId: 'b', job: null, phase: 'queued' });
  assert.equal(shownOf([], ids, [task('b', 'running')], null, now)?.phase, 'opening');
  assert.equal(shownOf([job('b', { tabId: null })], ids, team, null, now)?.phase, 'opening');
  assert.equal(shownOf([job('b')], ids, team, null, now)?.phase, 'live');
  assert.equal(
    shownOf([], ids, [task('lead', 'running', 'general')], null, now),
    null,
    '브라우저 일이 없으면 열지 않는다',
  );
});

test('끝나도 마지막 화면을 둔다: 서버가 목록에서 빼도 기억한 일로', () => {
  const now = Date.parse('2026-12-01T10:00:00Z');
  const ids = new Set(['b']);
  const ended = job('b', { done: true });
  assert.equal(shownOf([ended], ids, [], null, now)?.phase, 'done');
  assert.equal(shownOf([], ids, [], ended, now)?.job?.tabId, 'tab-b');
  assert.equal(shownOf([], new Set(['x']), [], ended, now), null, '다른 대화의 기억은 아니다');
});

test('같이 하기: 결재를 기다리는 동안 도와주세요, 돌려주면 러너를 기다림, 끝나면 끝남', () => {
  const now = Date.parse('2026-12-01T10:00:00Z');
  const helped = job('b', { help: true, owner: 'me' });
  assert.equal(phaseOf(helped, now, task('b', 'waiting')), 'help');
  assert.equal(phaseOf(helped, now, task('b', 'queued')), 'queued');
  assert.equal(phaseOf(helped, now, undefined), 'done', '반려 · 기한이면 끝남');
});

test('관리자가 쥔 탭: 남은 시간 동안 held, 지나면 다시 AI가 쓰는 화면', () => {
  const now = Date.parse('2026-12-01T10:00:00Z');
  const until = new Date(now + 9.5 * 60_000).toISOString();
  const held = job('b', { owner: 'me', holdUntil: until });
  assert.equal(phaseOf(held, now), 'held');
  assert.equal(minutesLeft(until, now), 10);
  assert.equal(phaseOf(held, now + 10 * 60_000), 'live');
  assert.equal(minutesLeft(null, now), 0);
});

test('단계: 관문이 알린 단계, 명령이 끊기면 생각하는 중, 단계를 모르면 일하는 중', () => {
  const at = new Date(10_000).toISOString();
  const typing = job('a', { step: { kind: 'type', x: null, y: null, at } });
  assert.equal(stepLabel(typing, 11_000), '입력하는 중');
  assert.equal(stepLabel(typing, 10_000 + THINKING_MS + 1), '생각하는 중');
  assert.equal(stepLabel(job('a'), 11_000), '일하는 중');
});

test('걸린 시간과 작업 줄의 한 줄', () => {
  assert.equal(elapsedOf(new Date(0).toISOString(), 42_000), '42초');
  assert.equal(elapsedOf(new Date(0).toISOString(), 185_000), '3분');
  assert.equal(elapsedOf(new Date(0).toISOString(), 3_900_000), '1시간 5분');
  const at = new Date(40_000).toISOString();
  const live = job('a', { step: { kind: 'type', x: null, y: null, at } });
  assert.equal(
    browseLine({ taskId: 'a', job: live, phase: 'live' }, 42_000),
    '브라우저 · 입력하는 중 · 42초',
  );
  assert.equal(browseLine({ taskId: 'a', job: live, phase: 'done' }, 42_000), null);
});

test('누른 자리는 누르기만', () => {
  const at = new Date(0).toISOString();
  assert.deepEqual(cursorOf(job('a', { step: { kind: 'click', x: 5, y: 6, at } })), {
    x: 5,
    y: 6,
    key: at,
  });
  assert.equal(cursorOf(job('a', { step: { kind: 'read', x: null, y: null, at } })), null);
});
