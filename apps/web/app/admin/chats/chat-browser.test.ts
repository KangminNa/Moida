import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  jobOf,
  known,
  type LiveJob,
  minutesLeft,
  phaseOf,
  STUCK_MS,
  shownOf,
  type TeamTask,
} from './chat-browser.ts';

// 대화 옆 칸 브라우저 화면 (2026-11-30): 이 대화의 일의 탭만, 기다림 · 끝남

const job = (taskId: string, more: Partial<LiveJob> = {}): LiveJob => ({
  taskId,
  tabId: `tab-${taskId}`,
  url: 'https://a.com/',
  waiting: null,
  waitingSince: null,
  done: false,
  help: false,
  canHold: false,
  holdUntil: null,
  ...more,
});
const task = (taskId: string, status: string, kind = 'browse') =>
  ({ taskId, kind, status }) as TeamTask;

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

test('기다림: 사람이 쓰는 중이면 waiting, 10분 넘으면 stuck(지금 하게 하기), 끝나면 done', () => {
  const now = Date.parse('2026-11-30T10:00:00Z');
  const since = (ms: number) => new Date(now - ms).toISOString();
  assert.equal(phaseOf(job('a'), now), 'live');
  assert.equal(
    phaseOf(job('a', { waiting: 'a.com', waitingSince: since(60_000) }), now),
    'waiting',
  );
  assert.equal(
    phaseOf(job('a', { waiting: 'a.com', waitingSince: since(STUCK_MS) }), now),
    'stuck',
  );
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

test('같이 하기: 결재를 기다리는 동안 도와주세요, 이어서 하면 러너를 기다림, 끝나면 끝남', () => {
  const now = Date.parse('2026-12-01T10:00:00Z');
  const helped = job('b', { help: true });
  assert.equal(phaseOf(helped, now, task('b', 'waiting')), 'help');
  assert.equal(phaseOf(helped, now, task('b', 'queued')), 'queued');
  assert.equal(phaseOf(helped, now, undefined), 'done', '반려 · 기한이면 끝남');
});

test('내가 하기: 남은 시간 동안 held, 지나면 다시 일하는 화면', () => {
  const now = Date.parse('2026-12-01T10:00:00Z');
  const until = new Date(now + 9.5 * 60_000).toISOString();
  assert.equal(phaseOf(job('b', { holdUntil: until }), now), 'held');
  assert.equal(minutesLeft(until, now), 10);
  assert.equal(phaseOf(job('b', { holdUntil: until }), now + 10 * 60_000), 'live');
  assert.equal(minutesLeft(null, now), 0);
});
