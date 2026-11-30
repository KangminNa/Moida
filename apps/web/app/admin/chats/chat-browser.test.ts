import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jobOf, known, type LiveJob, phaseOf, STUCK_MS } from './chat-browser.ts';

// 대화 옆 칸 브라우저 화면 (2026-11-30): 이 대화의 일의 탭만, 기다림 · 끝남

const job = (taskId: string, more: Partial<LiveJob> = {}): LiveJob => ({
  taskId,
  tabId: `tab-${taskId}`,
  url: 'https://a.com/',
  waiting: null,
  waitingSince: null,
  done: false,
  ...more,
});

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
